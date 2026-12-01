import type { AgentRunRequest, AgentRuntime } from "@rakazo/adapter-kit";
import {
  cutAtLimit,
  deadlineSignal,
  fitsLine,
  OPTCHAT_LIMITS,
  redactSecrets,
  shortestAttempt,
  utf8Bytes,
} from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { recordUsage } from "@rakazo/db";
import { getLogger } from "@rakazo/logging";
import type { SummarizedThread } from "./log-store.js";
import { OPTCHAT_COMPACTION_INSTRUCTIONS, tooLongMessage } from "./optchat.prompt.js";

/** One model call may take this long; a node that needs more is left for the next pass. */
export const OPTCHAT_CALL_TIMEOUT_MS = 2 * 60_000;

/** The same failure texts a run reports in place of an answer. */
const RUNTIME_FAILURE = /^(?:I hit a problem:|Unknown model )/i;

export type CompactRequest = {
  /** Names the node, for the call's usage record. */
  label: string;
  /** The `<chat>` message: the compaction view up to the node. */
  chat: string;
  /** The task, ending the first message. */
  task: string;
  signal: AbortSignal;
};

export type CompactResult = {
  /** The line, within the limit unless every attempt was over it. */
  content: string;
  /** How many replies it took. */
  attempts: number;
};

export type NodeCompactor = (request: CompactRequest) => Promise<CompactResult | undefined>;

export type NodeCompactorDeps = {
  prisma: PrismaClient;
  runtime: AgentRuntime;
  thread: SummarizedThread;
  /** Pays for the calls. */
  userId: string;
  model: AgentRunRequest["model"];
  secrets?: readonly string[];
};

/**
 * Writes one node's line with the provider-neutral runtime: no tools, and a conversation of the
 * chat view, the task and, while the line is over the limit, "Too long" corrections. At most five
 * replies are asked for and the shortest is kept. A call that fails ends the node: nothing is
 * stored, and a later pass asks again.
 */
export function createNodeCompactor(deps: NodeCompactorDeps): NodeCompactor {
  const { thread } = deps;
  const secrets = deps.secrets ?? [];

  async function ask(
    request: CompactRequest,
    history: AgentRunRequest["history"],
    prompt: string,
    attempt: number,
  ): Promise<string | undefined> {
    const operationId = `optchat:${thread.id}:${request.label}:${attempt}`;
    const attribution = {
      spaceId: thread.spaceId,
      userId: deps.userId,
      botId: thread.botId,
      operationId,
      operationKind: "compaction" as const,
    };
    let line = "";
    let failed = false;
    for await (const event of deps.runtime.run(
      {
        botId: thread.botId,
        threadId: thread.id,
        runId: operationId,
        usageOperationKind: "compaction",
        onUsage: async (event) => {
          await recordUsage(deps.prisma, event, attribution);
        },
        prompt,
        instructions: OPTCHAT_COMPACTION_INSTRUCTIONS,
        history,
        tools: [],
        model: deps.model,
        // An empty answer must reach the check below, not become the runtime's own fallback text.
        allowSilentEmpty: true,
      },
      {
        operationId,
        traceId: `optchat:${thread.id}`,
        spaceId: thread.spaceId,
        userId: deps.userId,
        signal: deadlineSignal(OPTCHAT_CALL_TIMEOUT_MS, request.signal),
      },
    )) {
      if (event.type === "usage" && !event.accounted) {
        await recordUsage(deps.prisma, event, attribution);
      }
      if (event.type === "text" && RUNTIME_FAILURE.test(event.text.trim())) failed = true;
      if (event.type === "done" && event.text) {
        const text = event.text.trim();
        if (RUNTIME_FAILURE.test(text)) failed = true;
        else line = text;
      }
    }
    if (failed || !line) {
      getLogger().warn("optchat summary call returned no line", {
        "thread.id": thread.id,
        "optchat.node": request.label,
        "optchat.failed": failed,
      });
      return undefined;
    }
    return secrets.length ? redactSecrets(line, secrets) : line;
  }

  return async (request) => {
    const history: AgentRunRequest["history"] = [{ role: "user", content: request.chat }];
    let prompt = request.task;
    const replies: string[] = [];
    while (replies.length < OPTCHAT_LIMITS.maxLengthAttempts) {
      const attempt = replies.length + 1;
      const line = await ask(request, history, prompt, attempt);
      if (line === undefined) return undefined;
      replies.push(line);
      if (fitsLine(line)) return { content: line, attempts: attempt };
      history.push({ role: "user", content: prompt }, { role: "assistant", content: line });
      prompt = tooLongMessage(utf8Bytes(line), cutAtLimit(line));
    }
    const shortest = shortestAttempt(replies);
    return shortest === undefined ? undefined : { content: shortest, attempts: replies.length };
  };
}
