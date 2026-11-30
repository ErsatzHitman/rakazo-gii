import type { Bot } from "@rakazo/contracts";
import type { ComponentProps, Dispatch, ReactNode, SetStateAction } from "react";
import type { createSpaceRpc } from "../../lib/query/rpc";
import { RoutineEditor } from "../routines/RoutineEditor";
import type { RoutineList } from "../routines/RoutineList";
import { BotSettings } from "./bots/bot-panel";
import { ResizableSidePanel } from "./resizable-side-panel";
import type { Panel } from "./right-panel-state";
import { SpecialistInspector } from "./specialists/specialist-inspector";

/** The panel beside the chat: the Chief of Staff's settings, a routine, or a specialist. */
export function ShellSidePanel({
  rpc,
  panel,
  setPanel,
  active,
  specialistRunId,
  setBots,
  refreshBots,
  computerOpen,
  computerPanel,
  routineList,
  routineEditorProps,
  modelFocusRequest,
  onCoversChat,
  onOverlays,
}: {
  rpc: ReturnType<typeof createSpaceRpc>;
  panel: Panel;
  setPanel: (panel: Panel) => void;
  active: Bot | undefined;
  /** The specialist the URL names, whose panel is open while `panel` is "specialist". */
  specialistRunId: string | null;
  setBots: Dispatch<SetStateAction<Bot[]>>;
  refreshBots: () => Promise<void>;
  computerOpen: boolean;
  computerPanel: ReactNode;
  routineList: Omit<ComponentProps<typeof RoutineList>, "preview">;
  routineEditorProps: ComponentProps<typeof RoutineEditor> | null;
  modelFocusRequest: number;
  onCoversChat: (covers: boolean) => void;
  onOverlays: (overlays: boolean) => void;
}) {
  const open = Boolean(panel && active);
  const botView = panel === "routines" || panel === "pages" || panel === "settings" ? panel : null;

  return (
    <ResizableSidePanel
      open={open}
      panel={panel ?? "closed"}
      onCoversChat={onCoversChat}
      onOverlays={onOverlays}
      onEscape={
        (panel === "settings" && !computerOpen) || panel === "specialist"
          ? () => setPanel(null)
          : undefined
      }
    >
      {open ? (
        <div className="rk-scroll h-full w-full overflow-y-auto px-5 pt-3.5 pb-[17px]">
          {panel === "specialist" && specialistRunId ? (
            <SpecialistInspector
              key={specialistRunId}
              runId={specialistRunId}
              rpc={rpc}
              onClose={() => setPanel(null)}
            />
          ) : null}
          {botView && active ? (
            <BotSettings
              key={active.id}
              bot={active}
              view={botView}
              onViewChange={setPanel}
              onClose={() => setPanel(null)}
              computer={computerPanel}
              routines={routineList}
              focusModel={modelFocusRequest}
              onSave={async ({ computerMode, ...patch }) => {
                if (computerMode !== undefined && computerMode !== active.computerMode) {
                  await rpc.bots.setComputer({
                    botId: active.id,
                    mode: computerMode,
                  });
                }
                const updated = await rpc.bots.update({ botId: active.id, ...patch });
                setBots((current) => current.map((bot) => (bot.id === updated.id ? updated : bot)));
                // Persistence succeeded; a failed navigation refresh must not undo the tool edit.
                await refreshBots().catch(() => undefined);
              }}
              onExport={async () => {
                const manifest = await rpc.export.bot({ botId: active.id });
                const blob = new Blob([JSON.stringify(manifest, null, 2)], {
                  type: "application/json",
                });
                const url = URL.createObjectURL(blob);
                const a = document.createElement("a");
                a.href = url;
                a.download = `${active.name.toLowerCase().replace(/\s+/g, "-")}-export.json`;
                a.click();
                URL.revokeObjectURL(url);
              }}
            />
          ) : null}
          {panel === "routine" && routineEditorProps ? (
            <RoutineEditor {...routineEditorProps} />
          ) : null}
        </div>
      ) : null}
    </ResizableSidePanel>
  );
}
