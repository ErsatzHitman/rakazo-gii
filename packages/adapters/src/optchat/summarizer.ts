import type { NodeKey, OptChatLimits, ViewState } from "@rakazo/core";
import {
  appendLeaf,
  childrenOf,
  clipToolOutput,
  compactionContextFor,
  deadlineSignal,
  EMPTY_VIEW,
  fitsLine,
  leafReady,
  mergeSource,
  mergeUnlockedBy,
  nodeEnd,
  nodeFirst,
  nodeId,
  nodeLabel,
  optChatLimits,
  parentOf,
  ReadyQueue,
  renderView,
  shrinkView,
  siblingOf,
  syncCompactionView,
  utf8Bytes,
} from "@rakazo/core";
import { getLogger } from "@rakazo/logging";
import { personLineSpeaker } from "../runtime/context/history-speakers.js";
import type { LeafOptions } from "./leaf-text.js";
import { leafSource } from "./leaf-text.js";
import type { LogRow, LogStore, SummarizedThread, ViewSave } from "./log-store.js";
import type { CompactRequest, CompactResult } from "./node-compactor.js";
import { NodeStore } from "./node-store.js";
import { leafLine, mergeCompactionTask, messageCompactionTask } from "./optchat.prompt.js";

/** What a leaf's model call reads of a message at most; past it the middle is left out. */
const MODEL_SOURCE_MAX_CHARS = 100_000;
/** Messages read per page when the log catches up with the thread. */
const MESSAGE_PAGE = 200;
/** Unbuilt leaves read per page when looking for leaves to build. */
const LEAF_PAGE = 32;
/** Ready merges read at a time: what an earlier pass or process left, and what a pass cut short left. */
const MERGE_SEED = 64;
/** The longest a timer may be set for. */
const MAX_TIMER_MS = 2 ** 31 - 1;
/** A pass runs again after losing the view to another writer at most this many times. */
const MAX_VIEW_CONFLICTS = 3;

export type SummaryPorts = {
  store: LogStore;
  /** Writes a node's line with the model; absent where no usable summarizer model exists. */
  compact: ((request: CompactRequest) => Promise<CompactResult | undefined>) | undefined;
  secrets?: readonly string[];
  limits?: Partial<OptChatLimits>;
};

export type PassOptions = {
  /** No node is started after this time (epoch milliseconds). */
  deadline: number;
  signal?: AbortSignal;
  /**
   * Build only the leaves of messages with a `seq` below this, and no merge: what a turn waits
   * for. The merges and later leaves are left to a pass without it.
   */
  leavesBeforeSeq?: number;
};

export type PassResult = {
  /** Nodes stored by this pass. */
  built: number;
  /** Nodes a model call could not write: they stay unbuilt and a later pass asks again. */
  failed: number;
  /**
   * Whether every node that could be built is: false when the deadline or the lease stopped the
   * pass with work left, or a node failed, and a later pass has to finish. Always false under
   * `leavesBeforeSeq`, which leaves the merges to a later pass.
   */
  complete: boolean;
};

type Pending = { index: number; source: string };

/**
 * One pass over a thread's conversation log, by the single holder of its lease: new messages get
 * their leaf and their line in the view, every node that is ready is built (up to eight model
 * calls at once), the view is shrunk when it is over its mark, and the view is saved. A node that
 * cannot be written is left unbuilt, and the pass goes on without it.
 */
export async function runSummaryPass(
  ports: SummaryPorts,
  thread: SummarizedThread,
  options: PassOptions,
): Promise<PassResult> {
  const total: PassResult = { built: 0, failed: 0, complete: false };
  for (let conflicts = 0; conflicts <= MAX_VIEW_CONFLICTS; conflicts += 1) {
    const pass = new ThreadPass(ports, thread, options);
    const saved = await pass.run();
    total.built += pass.built;
    total.failed = pass.failed;
    total.complete = pass.complete;
    if (saved) return total;
  }
  throw new Error(`The conversation log view of thread ${thread.id} kept changing under a pass`);
}

class ThreadPass {
  built = 0;
  failed = 0;
  complete = false;

  private readonly nodes: NodeStore;
  private readonly limits: OptChatLimits;
  private view: ViewState = EMPTY_VIEW;
  private compaction: ViewState | undefined;
  private version: number | null = null;
  /** The bytes of the view as last saved: nodes built since then change them. */
  private savedBytes = 0;
  private dirty = false;
  private chatMerged = false;
  private fatal: unknown;
  /** The pass stopped starting work, at its deadline or on losing its lease. */
  private stopped = false;
  /** How many leading leaves are built, with every node covering only them. */
  private frontier = 0;
  /** Leaves of specialists still working: unbuilt until their cards settle. */
  private readonly deferred = new Set<number>();

  private readonly inflight = new Map<string, Promise<void>>();
  private readonly skipped = new Set<string>();
  private readonly merges = new ReadyQueue();
  private pending: Pending[] = [];
  private nextLeaf = 0;
  private leavesExhausted = false;

  constructor(
    private readonly ports: SummaryPorts,
    private readonly thread: SummarizedThread,
    private readonly options: PassOptions,
  ) {
    this.nodes = new NodeStore(ports.store);
    this.limits = optChatLimits(ports.limits);
  }

  /** False when the view was changed by another writer, and the pass has to start over. */
  async run(): Promise<boolean> {
    await this.loadView();
    await this.catchUpWithThread();
    await this.syncCompaction();
    if (this.dirty && !(await this.saveView())) return false;
    await this.buildReadyNodes();
    await this.advanceFrontier();
    await this.shrinkChatView();
    if (!this.dirty && (await this.viewBytes()) === this.savedBytes) return true;
    return this.saveView();
  }

  private async loadView(): Promise<void> {
    const stored = await this.ports.store.loadView();
    if (!stored) return;
    const keys = (lines: Array<[number, number]>) =>
      lines.map(([level, index]): NodeKey => ({ level, index }));
    this.version = stored.version;
    this.savedBytes = stored.viewBytes;
    this.frontier = stored.leavesBuiltThrough;
    this.nextLeaf = this.frontier;
    this.view = {
      leafCount: stored.view.leafCount,
      lines: keys(stored.view.lines),
      shrinking: stored.view.shrinking,
    };
    const compactionLines = keys(stored.compaction.lines);
    const lastLine = compactionLines.at(-1);
    this.compaction = lastLine
      ? {
          leafCount: nodeEnd(lastLine),
          lines: compactionLines,
          shrinking: stored.compaction.shrinking,
        }
      : undefined;
  }

  /** Gives every new message its leaf and appends the leaf's line to the view. */
  private async catchUpWithThread(): Promise<void> {
    const { store } = this.ports;
    let afterSeq = (await store.lastEntry())?.seq ?? -1;
    for (;;) {
      const rows = await store.messagesAfter(afterSeq, MESSAGE_PAGE);
      const last = rows.at(-1);
      if (!last) break;
      afterSeq = last.seq;
      const loggable = rows.filter((row) => this.leafOf(row, undefined) !== undefined);
      if (loggable.length) await store.assign(loggable.map((row) => row.id));
      if (rows.length < MESSAGE_PAGE) break;
    }
    const lastIndex = (await store.lastEntry())?.index ?? -1;
    while (this.view.leafCount <= lastIndex) {
      this.view = appendLeaf(this.view);
      this.dirty = true;
    }
  }

  private async syncCompaction(): Promise<void> {
    const { view, rebuilt } = await this.nodes.settle((probe) =>
      syncCompactionView(this.compaction, this.view, {
        isBuilt: probe.isBuilt,
        lineBytes: probe.lineBytes,
        chatMerged: this.chatMerged,
        limits: this.limits,
      }),
    );
    if (view.lines.length && (rebuilt || !sameLines(view.lines, this.compaction?.lines)))
      this.dirty = true;
    this.compaction = view;
    this.chatMerged = false;
  }

  private async shrinkChatView(): Promise<void> {
    const { view, merged } = await this.nodes.settle((probe) =>
      shrinkView(this.view, {
        isBuilt: probe.isBuilt,
        lineBytes: probe.lineBytes,
        high: this.limits.viewHighBytes,
        low: this.limits.viewLowBytes,
      }),
    );
    if (merged.length || view.shrinking !== this.view.shrinking) this.dirty = true;
    this.view = view;
    this.chatMerged = merged.length > 0;
    await this.syncCompaction();
  }

  private async saveView(): Promise<boolean> {
    const compaction = this.compaction ?? EMPTY_VIEW;
    const viewBytes = await this.viewBytes();
    const save: ViewSave = {
      view: {
        leafCount: this.view.leafCount,
        lines: this.view.lines.map((key) => [key.level, key.index]),
        shrinking: this.view.shrinking,
      },
      compaction: {
        lines: compaction.lines.map((key) => [key.level, key.index]),
        shrinking: compaction.shrinking,
      },
      viewBytes,
      leavesBuiltThrough: this.frontier,
    };
    if (!(await this.ports.store.saveView(save, this.version))) return false;
    this.version = (this.version ?? 0) + 1;
    this.savedBytes = viewBytes;
    this.dirty = false;
    return true;
  }

  private viewBytes(): Promise<number> {
    return this.nodes.settle((probe) =>
      this.view.lines.reduce((sum, key) => sum + probe.lineBytes(key), 0),
    );
  }

  private leafOf(row: LogRow, people: ReadonlyMap<string, string> | null | undefined) {
    const options: LeafOptions = {
      ...(this.ports.secrets ? { secrets: this.ports.secrets } : {}),
      ...(people && row.role === "user" ? { speaker: personLineSpeaker(people, row) } : {}),
    };
    return leafSource(row, options);
  }

  private expired(): boolean {
    return (
      this.fatal !== undefined ||
      Date.now() >= this.options.deadline ||
      this.options.signal?.aborted === true
    );
  }

  /** Builds leaves and merges, in turn, until none is ready or the deadline passes. */
  private async buildReadyNodes(): Promise<void> {
    if (this.options.leavesBeforeSeq !== undefined) {
      await this.drain();
      if (this.fatal !== undefined) throw this.fatal;
      return;
    }
    let leftOver = false;
    for (;;) {
      for (const key of await this.readyMerges(MERGE_SEED)) this.merges.enqueue(key);
      const builtBefore = this.built;
      await this.drain();
      if (this.fatal !== undefined) throw this.fatal;
      if (this.stopped) break;
      leftOver = (await this.readyMerges(1)).length > 0;
      if (!leftOver || this.built === builtBefore) break;
    }
    this.complete = !this.stopped && this.failed === 0 && !leftOver;
  }

  /** Merges ready from the frontier on, without those a model call already failed to write. */
  private async readyMerges(limit: number): Promise<NodeKey[]> {
    const ready = await this.ports.store.readyMerges(limit, this.frontier);
    return ready.filter((key) => !this.skipped.has(nodeId(key)));
  }

  private async drain(): Promise<void> {
    const slots = this.limits.maxConcurrentCompactions;
    for (;;) {
      while (this.inflight.size < slots) {
        if (this.expired()) {
          this.stopped = true;
          break;
        }
        const task = await this.nextTask();
        if (!task) break;
        this.start(task.id, task.work);
      }
      if (!this.inflight.size) return;
      await Promise.race(this.inflight.values());
    }
  }

  /**
   * Raises the frontier to the first leaf still unbuilt, or past the last one: every leaf before it
   * is built, and so is every node that covers only them, once a pass has built all that was ready.
   */
  private async advanceFrontier(): Promise<void> {
    if (!this.complete) return;
    const [firstUnbuilt] = await this.ports.store.unbuiltLeaves({
      limit: 1,
      fromIndex: this.frontier,
    });
    const next = firstUnbuilt ?? this.view.leafCount;
    if (next <= this.frontier) return;
    this.frontier = next;
    this.dirty = true;
  }

  private start(id: string, work: () => Promise<void>): void {
    const task = work()
      .catch((error: unknown) => {
        this.fatal ??= error;
      })
      .finally(() => this.inflight.delete(id));
    this.inflight.set(id, task);
  }

  /** A ready leaf first, since turns wait on them, then a ready merge. */
  private async nextTask(): Promise<{ id: string; work: () => Promise<void> } | undefined> {
    const window = this.limits.unbuiltLinesBeforeLeafStart;
    while (this.pending.length < window && !this.leavesExhausted) await this.loadLeaves();
    const leaf = this.pending.find(
      (candidate, position) =>
        leafReady(position, window) &&
        !this.inflight.has(leafId(candidate.index)) &&
        !this.skipped.has(leafId(candidate.index)),
    );
    if (leaf) return { id: leafId(leaf.index), work: () => this.buildLeaf(leaf) };
    if (this.options.leavesBeforeSeq !== undefined) return undefined;
    for (let key = this.merges.dequeue(); key; key = this.merges.dequeue()) {
      if (
        this.nodes.isBuilt(key) ||
        this.skipped.has(nodeId(key)) ||
        this.inflight.has(nodeId(key))
      )
        continue;
      const parent = key;
      return { id: nodeId(parent), work: () => this.buildMerge(parent) };
    }
    return undefined;
  }

  /** The next page of unbuilt leaves, without those of specialists still working. */
  private async loadLeaves(): Promise<void> {
    const { store } = this.ports;
    const indexes = await store.unbuiltLeaves({ limit: LEAF_PAGE, fromIndex: this.nextLeaf });
    if (indexes.length < LEAF_PAGE) this.leavesExhausted = true;
    const last = indexes.at(-1);
    if (last === undefined) return;
    this.nextLeaf = last + 1;
    const leaves = await store.leaves(indexes);
    const people = await store.people(leaves.map((leaf) => leaf.message));
    const { leavesBeforeSeq } = this.options;
    for (const { index, message } of leaves) {
      // Leaves follow `seq`, so the first one at or past the bound ends the search.
      if (leavesBeforeSeq !== undefined && message.seq >= leavesBeforeSeq) {
        this.leavesExhausted = true;
        break;
      }
      const source = this.leafOf(message, people);
      if (source?.deferred) {
        this.deferred.add(index);
        continue;
      }
      this.pending.push({
        index,
        source: source?.text ?? leafLine("note", "(no text)"),
      });
    }
  }

  private async buildLeaf(leaf: Pending): Promise<void> {
    const key: NodeKey = { level: 0, index: leaf.index };
    const stored = await this.writeNode(key, leaf.source, (source) =>
      messageCompactionTask(leaf.index, clipToolOutput(source, MODEL_SOURCE_MAX_CHARS)),
    );
    if (stored) this.pending = this.pending.filter((candidate) => candidate.index !== leaf.index);
  }

  private async buildMerge(parent: NodeKey): Promise<void> {
    const children = childrenOf(parent);
    if (!children) return;
    const [first, second] = children;
    await this.nodes.load([first, second, parent]);
    const firstText = this.nodes.textOf(first);
    const secondText = this.nodes.textOf(second);
    if (this.nodes.isBuilt(parent) || firstText === undefined || secondText === undefined) return;
    await this.writeNode(parent, mergeSource(firstText, secondText), (source) =>
      mergeCompactionTask({
        first: nodeLabel(first),
        second: nodeLabel(second),
        firstMessage: nodeFirst(parent),
        lastMessage: nodeEnd(parent) - 1,
        source,
      }),
    );
  }

  /**
   * Stores the node: its source as it is when that fits a line, otherwise what the model writes.
   * False when the model could not, and the node stays unbuilt for this pass.
   */
  private async writeNode(
    key: NodeKey,
    source: string,
    taskFor: (source: string) => string,
  ): Promise<boolean> {
    let written: CompactResult | undefined = fitsLine(source)
      ? { content: source, attempts: 0 }
      : undefined;
    if (!written) {
      const { compact } = this.ports;
      written = compact ? await this.tryCompact(compact, key, taskFor(source)) : undefined;
    }
    if (!written) {
      this.failed += 1;
      this.skipped.add(nodeId(key));
      return false;
    }
    const stored = await this.ports.store.insertNode({
      key,
      content: written.content,
      size: utf8Bytes(written.content),
      attempts: written.attempts,
    });
    this.nodes.record(key, stored.content);
    this.built += 1;
    this.dirty = true;
    await this.queueUnlockedMerge(key);
    return true;
  }

  private async tryCompact(
    compact: NonNullable<SummaryPorts["compact"]>,
    key: NodeKey,
    task: string,
  ): Promise<CompactResult | undefined> {
    const label = nodeLabel(key);
    const lines = await this.nodes.settle((probe) =>
      compactionContextFor(this.compaction ?? EMPTY_VIEW, key, {
        isBuilt: probe.isBuilt,
        isDeferred: (line) => this.hasDeferredLeaf(line),
      }),
    );
    const chat = renderView(lines, (line) => this.nodes.textOf(line));
    try {
      return await compact({
        label,
        chat,
        task,
        signal: callSignal(this.options),
      });
    } catch (error) {
      // A failed call is the node's alone: it stays unbuilt and a later pass asks again.
      getLogger().warn("optchat summary call failed", {
        error,
        "thread.id": this.thread.id,
        "optchat.node": label,
      });
      return undefined;
    }
  }

  private hasDeferredLeaf(line: NodeKey): boolean {
    for (const index of this.deferred)
      if (index >= nodeFirst(line) && index < nodeEnd(line)) return true;
    return false;
  }

  private async queueUnlockedMerge(built: NodeKey): Promise<void> {
    if (this.options.leavesBeforeSeq !== undefined) return;
    await this.nodes.load([siblingOf(built), parentOf(built)]);
    const parent = mergeUnlockedBy(built, (key) => this.nodes.isBuilt(key));
    if (parent) this.merges.enqueue(parent);
  }
}

/** Ends a model call at the pass's deadline, or when its lease is lost. */
function callSignal({ deadline, signal }: PassOptions): AbortSignal {
  if (!Number.isFinite(deadline)) return signal ?? new AbortController().signal;
  return deadlineSignal(Math.min(Math.max(0, deadline - Date.now()), MAX_TIMER_MS), signal);
}

function leafId(index: number): string {
  return nodeId({ level: 0, index });
}

function sameLines(left: readonly NodeKey[], right: readonly NodeKey[] | undefined): boolean {
  return (
    right !== undefined &&
    left.length === right.length &&
    left.every((key, at) => nodeId(key) === nodeId(right[at] as NodeKey))
  );
}
