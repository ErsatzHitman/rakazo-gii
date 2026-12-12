import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { PageIcon } from "@rakazo/chat-ui/web";
import type { PageSummary } from "@rakazo/contracts";
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@rakazo/ui-web";
import { Check } from "@rakazo/ui-web/icons";
import type { ComponentType } from "react";
import { useEffect, useMemo, useState } from "react";
import { formatRelativeTime } from "../../lib/locale/relative-time";

/** Pages listed before anything is typed. */
const RECENT_PAGES = 5;

export type CommandPaletteAction = {
  id: string;
  label: string;
  icon: ComponentType<{ size?: number; strokeWidth?: number; "aria-hidden"?: boolean }>;
  checked?: boolean;
  onSelect: () => void;
};

export function CommandPalette({
  open,
  onOpenChange,
  actions,
  pages = [],
  onSelectPage,
  onSearchChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  actions: CommandPaletteAction[];
  /** Pages the Chief of Staff built in this Space. */
  pages?: PageSummary[];
  onSelectPage?: (page: PageSummary) => void;
  /** The typed search, so pages beyond the first loaded can be asked for. */
  onSearchChange?: (search: string) => void;
}) {
  const [search, setSearch] = useState("");
  useEffect(() => onSearchChange?.(search), [search, onSearchChange]);
  useEffect(() => {
    if (!open) setSearch("");
  }, [open]);

  const filteredActions = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!needle) return actions;
    return actions.filter((action) => action.label.toLowerCase().includes(needle));
  }, [actions, search]);

  // Without a search only the latest few pages show, so actions stay in reach; with one, titles
  // that start with it come first, and if one does the pages lead the menu.
  const needle = search.trim().toLowerCase();
  const filteredPages = useMemo(() => {
    if (!needle) return pages.slice(0, RECENT_PAGES);
    const starts = (page: PageSummary) => page.title.toLowerCase().startsWith(needle);
    return pages
      .filter((page) => page.title.toLowerCase().includes(needle))
      .sort((a, b) => Number(starts(b)) - Number(starts(a)));
  }, [pages, needle]);
  const pagesFirst =
    needle !== "" && filteredPages.some((page) => page.title.toLowerCase().startsWith(needle));
  const pagesGroup =
    filteredPages.length > 0 && onSelectPage ? (
      <CommandGroup heading={t`Pages`}>
        {filteredPages.map((page) => (
          <CommandItem
            key={page.id}
            value={`page:${page.id}`}
            onSelect={() => {
              onOpenChange(false);
              onSelectPage(page);
            }}
            className="items-center gap-3 rounded-xl! px-2.5 py-2.5"
          >
            <span className="flex size-8 shrink-0 items-center justify-center rounded-sm bg-muted">
              <PageIcon className="h-[17px] w-[13px]" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium text-foreground" dir="auto">
                {page.title}
              </span>
              <span className="mt-0.5 block truncate text-body-sm text-muted-foreground">
                {formatRelativeTime(page.updatedAt)}
              </span>
            </span>
          </CommandItem>
        ))}
      </CommandGroup>
    ) : null;
  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t`Command menu`}
      description={t`Search actions and settings`}
      className="sm:max-w-xl"
    >
      <Command
        shouldFilter={false}
        className="rounded-xl! bg-popover"
        data-testid="command-palette"
      >
        <CommandInput
          value={search}
          onValueChange={setSearch}
          placeholder={t`Search`}
          aria-label={t`Search`}
          data-testid="command-palette-search"
        />
        <CommandList className="max-h-80" data-testid="command-palette-list">
          <CommandEmpty>
            <Trans>No results</Trans>
          </CommandEmpty>
          {pagesFirst ? pagesGroup : null}
          {pagesFirst ? null : pagesGroup}
          {filteredActions.length > 0 ? (
            <CommandGroup>
              {filteredActions.map((action) => (
                <CommandItem
                  key={action.id}
                  value={action.id}
                  aria-checked={action.checked}
                  data-testid={`command-palette-action-${action.id}`}
                  onSelect={() => {
                    onOpenChange(false);
                    action.onSelect();
                  }}
                  className="items-center gap-3 rounded-xl! px-2.5 py-2.5"
                >
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
                    <action.icon size={16} strokeWidth={1.8} aria-hidden />
                  </span>
                  <span className="min-w-0 flex-1 truncate font-medium text-foreground">
                    {action.label}
                  </span>
                  {action.checked ? (
                    <Check
                      size={16}
                      strokeWidth={1.8}
                      className="text-muted-foreground"
                      aria-hidden
                    />
                  ) : null}
                </CommandItem>
              ))}
            </CommandGroup>
          ) : null}
        </CommandList>
      </Command>
    </CommandDialog>
  );
}
