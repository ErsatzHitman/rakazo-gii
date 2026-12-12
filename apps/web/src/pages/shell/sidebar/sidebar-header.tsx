import { useLingui } from "@lingui/react/macro";
import { Button, GiiMark } from "@rakazo/ui-web";
import { Bell, PanelLeft, PanelLeftClose, Search } from "@rakazo/ui-web/icons";
import { IconTooltip } from "../../../components/IconTooltip";
import { WindowChrome } from "../../../components/WindowChrome";
import { desktopBridge, windowChromeKind } from "../../../lib/platform/desktop";
import { useAppRail } from "../app-rail";

// A size class, since the Button sizes any svg without one to 16px.
const ICON = "size-5";
const TOGGLE_ICON = `${ICON} rtl:rotate-180`;

export function SidebarHeader({
  mini = false,
  activityMode,
  toggleActivityMode,
  searchOpen = false,
  onSearch,
  setBotsSidebarCollapsedPref,
}: {
  mini?: boolean;
  activityMode: boolean;
  toggleActivityMode: () => void;
  searchOpen?: boolean;
  onSearch?: () => void;
  setBotsSidebarCollapsedPref: (collapsed: boolean) => void;
}) {
  const { t } = useLingui();
  const chromeKind = windowChromeKind(desktopBridge());
  const hasWindowChrome = chromeKind !== "none";
  // The rail holds the window controls from md up; the phone drawer still needs them.
  const rail = useAppRail();
  const toggleLabel = mini ? t`Show bots` : t`Minimize bots`;
  // In the icon rail the actions stack, so a label above or below covers its neighbour.
  const labelSide = mini ? "inline-end" : undefined;
  // In the rail the buttons share the bot tiles' box, so hover shapes line up. Elsewhere they
  // float like the chat header's.
  const railTile = mini ? "size-12 rounded-xl text-muted-foreground" : "";
  // Beside the macOS traffic lights the toggle keeps the spot it has in the open sidebar.
  const pinnedToggle = chromeKind === "darwin" && !rail;
  const toggle = (
    <IconTooltip label={toggleLabel} side={labelSide}>
      <Button
        variant={mini && !pinnedToggle ? "ghost" : "floating"}
        size="icon"
        className={`app-no-drag hidden md:inline-flex ${mini && pinnedToggle ? "fixed start-23 top-2.5 z-20" : railTile}`}
        aria-label={toggleLabel}
        data-testid={mini ? "restore-bots-sidebar" : "minimize-bots-sidebar"}
        onClick={() => setBotsSidebarCollapsedPref(!mini)}
      >
        {mini ? (
          <PanelLeft className={TOGGLE_ICON} size={20} aria-hidden="true" />
        ) : (
          <PanelLeftClose className={TOGGLE_ICON} size={20} aria-hidden="true" />
        )}
      </Button>
    </IconTooltip>
  );
  return (
    <div
      className={`app-drag flex items-center ${mini ? `flex-col gap-1 px-0 pb-3 ${hasWindowChrome && !rail ? "pt-5" : "pt-2"}` : "justify-between px-3 pt-2.5 pb-3"}`}
    >
      <div className={`flex items-center ${mini ? "flex-col gap-2" : "gap-2"}`}>
        {hasWindowChrome ? <WindowChrome className={rail ? "md:hidden" : undefined} /> : null}
        {toggle}
      </div>
      {!mini ? (
        <div className="@container min-w-0 flex-1">
          <div className="hidden items-center gap-2 px-2 text-body font-semibold text-foreground @min-[44px]:flex">
            <GiiMark size={28} />
            <span className="hidden whitespace-nowrap @min-[120px]:inline">GII Atlas</span>
          </div>
        </div>
      ) : null}
      {/* Fits beside the macOS window controls at the narrowest sidebar width. */}
      <div className={`relative flex items-center gap-1 ${mini ? "flex-col" : ""}`}>
        {onSearch && !mini ? (
          <IconTooltip label={t`Search`} side={labelSide}>
            <Button
              variant="floating"
              size="icon"
              aria-label={t`Search`}
              aria-pressed={searchOpen}
              data-testid="sidebar-search-trigger"
              onClick={onSearch}
              className="app-no-drag aria-pressed:bg-accent aria-pressed:text-link"
            >
              <Search className={ICON} size={20} aria-hidden="true" />
            </Button>
          </IconTooltip>
        ) : null}
        {mini ? null : (
          <IconTooltip label={t`Activity`} side={labelSide}>
            <Button
              variant="floating"
              size="icon"
              aria-label={t`Activity`}
              aria-pressed={activityMode}
              data-activity-mode={activityMode ? "on" : "off"}
              onClick={toggleActivityMode}
              className="app-no-drag aria-pressed:bg-accent aria-pressed:text-link"
            >
              {/* A filled bell marks Activity on, so on and hovered never look alike. */}
              <Bell
                className={ICON}
                size={20}
                fill={activityMode ? "currentColor" : "none"}
                aria-hidden="true"
              />
            </Button>
          </IconTooltip>
        )}
      </div>
    </div>
  );
}
