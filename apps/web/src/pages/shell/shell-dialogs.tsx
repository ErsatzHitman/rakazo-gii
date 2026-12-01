import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { ComponentProps, RefObject } from "react";
import { useDeferredValue, useState } from "react";
import { PAGE_PARAM } from "../../lib/pages/pages";
import { useSpaceQueries } from "../../lib/query/query";
import type { createSpaceRpc } from "../../lib/query/rpc";
import { selectSpace } from "../../lib/query/rpc";
import type { CommandPaletteAction } from "./command-palette";
import { CommandPalette } from "./command-palette";
import { DeleteItemDialog, NewSpaceDialog } from "./create-delete-dialogs";

/** Which of the shell's dialogs and menus are open. */
export function useShellDialogs() {
  const [newSpaceOpen, setNewSpaceOpen] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  return { newSpaceOpen, setNewSpaceOpen, commandPaletteOpen, setCommandPaletteOpen };
}

export type ShellDialogsState = ReturnType<typeof useShellDialogs>;

/** The shell's new Space dialog, routine delete confirmation and command palette. */
export function ShellDialogs({
  dialogs,
  rpc,
  alive,
  navigate,
  refreshBots,
  closeMobileSidebar,
  deleteRoutineDialogProps,
  paletteActions,
}: {
  dialogs: ShellDialogsState;
  rpc: ReturnType<typeof createSpaceRpc>;
  alive: RefObject<boolean>;
  navigate: (path: string) => void;
  refreshBots: () => Promise<void>;
  closeMobileSidebar: () => void;
  deleteRoutineDialogProps: ComponentProps<typeof DeleteItemDialog> | null;
  paletteActions: CommandPaletteAction[];
}) {
  const { newSpaceOpen, setNewSpaceOpen, commandPaletteOpen, setCommandPaletteOpen } = dialogs;
  const queries = useSpaceQueries();
  const [pageSearch, setPageSearch] = useState("");
  const pageQuery = useDeferredValue(pageSearch.trim());
  const pages = useQuery({
    ...queries.pages.list.queryOptions({ input: pageQuery ? { query: pageQuery } : {} }),
    enabled: commandPaletteOpen,
    placeholderData: keepPreviousData,
  });
  return (
    <>
      <CommandPalette
        open={commandPaletteOpen}
        onOpenChange={setCommandPaletteOpen}
        pages={pages.data?.items.filter((page) => page.botId)}
        onSearchChange={setPageSearch}
        onSelectPage={(page) => {
          closeMobileSidebar();
          navigate(`/app/${page.botId}?${PAGE_PARAM}=${encodeURIComponent(page.id)}`);
        }}
        actions={paletteActions.map((action) => ({
          ...action,
          onSelect: () => {
            closeMobileSidebar();
            action.onSelect();
          },
        }))}
      />

      {newSpaceOpen ? (
        <NewSpaceDialog
          onCancel={() => setNewSpaceOpen(false)}
          onCreate={async (name, client) => (await client.spaces.create({ name })).id}
          loadItems={() => rpc.availability.items()}
          chooseItems={async (spaceId, items, client) => {
            await client.availability.chooseForSpace({
              spaceId,
              items: items.map(({ kind, id }) => ({ kind, id })),
            });
          }}
          onDone={(spaceId) => {
            if (!alive.current) return;
            if (!selectSpace(spaceId)) {
              setNewSpaceOpen(false);
              void refreshBots();
              return;
            }
            window.location.assign("/onboarding");
          }}
        />
      ) : null}

      {deleteRoutineDialogProps ? <DeleteItemDialog {...deleteRoutineDialogProps} /> : null}
    </>
  );
}
