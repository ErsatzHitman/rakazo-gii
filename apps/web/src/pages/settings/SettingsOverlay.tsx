import { useLingui } from "@lingui/react/macro";
import { useTimeout } from "@rakazo/chat-ui/hooks";
import type { BotAvatarSet, LabFeature, SpaceMemoryConfig } from "@rakazo/contracts";
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Spinner,
} from "@rakazo/ui-web";
import { ChevronLeft, ChevronRight, XIcon } from "@rakazo/ui-web/icons";
import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import {
  CloudComputerSizes,
  useCloudComputers,
} from "../../components/computers/CloudComputerSizes";
import {
  ComputerDeviceSettings,
  useComputerDevices,
} from "../../components/computers/ComputerDeviceSettings";
import { computersAreUnavailable } from "../../components/computers/ComputersUnavailableHint";
import { ApprovalRulesSettings } from "../../components/settings/ApprovalRulesSettings";
import { ProviderUsage } from "../../components/settings/ProviderUsage";
import { SETTINGS_CONTENT_WIDTH } from "../../components/settings/SettingsRows";
import { SpecialistProfilesSettings } from "../../components/specialists/SpecialistProfilesSettings";
import { VaultSettings } from "../../components/vault/VaultSettings";
import { canChooseOwnComputer } from "../../lib/computers/computer-sandbox";
import { desktopBridge } from "../../lib/platform/desktop";
import type { RpcClient } from "../../lib/query/rpc";
import { SpaceRpcProvider } from "../../lib/query/space-rpc";
import { useEventListener } from "../../lib/use-event-listener";
import { ModelSettingsOverlay } from "../model-settings/ModelSettingsOverlay";
import type { SettingsSpace } from "../shell/create-delete-dialogs";
import type { SettingsSection } from "../shell/shell-overlay-url";
import {
  ComputerSettingsPanel,
  GeneralSettingsPanels,
  UpdatesSettingsPanel,
} from "./AccountSettingsOverlay";
import { LabsSettingsPanel } from "./LabsSettingsPanel";
import { MemorySettingsOverlay } from "./MemorySettingsOverlay";
import { MessagingSettingsPanel } from "./MessagingSettingsPanel";
import type { OrganizationPage } from "./OrganizationSettingsPanel";
import { OrganizationOptionsMenu, OrganizationSettingsPanel } from "./OrganizationSettingsPanel";
import { PaymentWalletSettingsPanel } from "./PaymentWalletSettingsPanel";
import { SpaceSettingsPanel } from "./SpaceSettingsPanel";
import { SpacesSettingsPanel } from "./SpacesSettingsPanel";
import { useSettingsNavItems } from "./settings-nav";
import { UsageSettingsPanel } from "./UsageSettingsPanel";
import { VoiceSettingsOverlay } from "./VoiceSettingsOverlay";

export function SettingsOverlay({
  space,
  spaces = [],
  onOpenSpace,
  onNewSpace,
  onRenameSpace,
  onDeleteSpace,
  email,
  name,
  section: requestedSection,
  onSectionChange,
  onNameSaved,
  timezone,
  onTimezoneChange,
  botAvatarSet,
  onBotAvatarSetChange,
  onAccountImported,
  labs,
  labsAvailable,
  onLabsChange,
  sandboxProvider,
  onSandboxProviderChange,
  canConfigureComputers = false,
  computerSettingsEnabled = false,
  messagingEnabled = false,
  paymentWalletProvider = null,
  memoryConfig,
  onMemoryConfigChange,
  onClose,
  onVoiceStatusMaybeChanged,
  onLeftSpace,
}: {
  /** The space the Space page edits; it need not be the selected space. */
  space?: SettingsSpace | null;
  spaces?: { id: string; name: string }[];
  onOpenSpace?: (spaceId: string) => void;
  onNewSpace?: () => void;
  onRenameSpace?: (spaceId: string, name: string, client: RpcClient) => Promise<void>;
  onDeleteSpace?: (spaceId: string) => Promise<void>;
  email?: string | null;
  name: string;
  section: SettingsSection;
  onSectionChange: (section: SettingsSection) => void;
  onNameSaved?: () => Promise<void>;
  timezone: string | null;
  onTimezoneChange: (timezone: string, client: RpcClient) => Promise<void>;
  botAvatarSet?: BotAvatarSet;
  onBotAvatarSetChange?: (set: BotAvatarSet) => Promise<void>;
  onAccountImported?: () => Promise<void>;
  labs: readonly LabFeature[];
  /** The Labs features this account can switch; Labs is hidden when there are none. */
  labsAvailable: readonly LabFeature[];
  onLabsChange: (labs: LabFeature[], client: RpcClient) => Promise<void>;
  sandboxProvider?: string | null;
  onSandboxProviderChange?: (sandboxProvider: string) => void;
  /** Admins choose where new computers run. */
  canConfigureComputers?: boolean;
  computerSettingsEnabled?: boolean;
  messagingEnabled?: boolean;
  /** The wallet this deployment lets bots spend from; none hides Wallet. */
  paymentWalletProvider?: { id: string; name: string } | null;
  memoryConfig: SpaceMemoryConfig | null | undefined;
  onMemoryConfigChange: (config: SpaceMemoryConfig | null) => void;
  onClose: () => void;
  onVoiceStatusMaybeChanged?: () => void | Promise<void>;
  /** After leaving a space, with the space the server moved this person to. */
  onLeftSpace?: (spaceId: string, activeSpaceId: string) => void;
}) {
  const { t, i18n } = useLingui();
  const panelRef = useRef<HTMLDivElement>(null);
  // State, not a ref: the overflow watcher must follow the nav when it remounts.
  const [nav, setNav] = useState<HTMLElement | null>(null);
  const [navOverflow, setNavOverflow] = useState({ previous: false, next: false });
  const usageRef = useRef<HTMLDivElement>(null);
  const [memoryBusy, setMemoryBusy] = useState(false);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [organizationPage, setOrganizationPage] = useState<OrganizationPage>("main");
  // A new object holds the hint for another four seconds; null lets it go.
  const [recoveryHold, setRecoveryHold] = useState<object | null>(null);
  const keepComputerRecovery = recoveryHold !== null;
  const showComputerSetup =
    computerSettingsEnabled &&
    (canConfigureComputers ||
      canChooseOwnComputer(sandboxProvider) ||
      keepComputerRecovery ||
      computersAreUnavailable(sandboxProvider));
  // Share these reads with the panel. Mounting another observer on error would start it over.
  const cloud = useCloudComputers();
  const computer = useComputerDevices();
  const devices = computer.devicesRead;
  const hasCloud = !!cloud.data?.computers.length;
  const hasDevices = !!devices.data?.length;
  const hasLocal = !!computer.local.data;
  // The overlay already reads on mount. On later visits refresh even stale rows:
  // only failures without usable data offer Retry.
  const refreshComputers = useEffectEvent(() => {
    for (const [read, hasData] of [
      [cloud, hasCloud],
      [devices, hasDevices],
      [computer.local, hasLocal],
    ] as const) {
      if (read.isEnabled && (read.isSuccess || hasData))
        void read.refetch({ cancelRefetch: false });
    }
  });
  const previousSection = useRef(requestedSection);
  useEffect(() => {
    if (requestedSection === "computer" && previousSection.current !== "computer")
      refreshComputers();
    previousSection.current = requestedSection;
  }, [requestedSection]);
  const checkingComputers =
    requestedSection === "computer" &&
    (cloud.isPending || devices.isPending || computer.local.isLoading);
  const showComputer =
    showComputerSetup ||
    checkingComputers ||
    hasCloud ||
    cloud.isError ||
    hasDevices ||
    devices.isError ||
    hasLocal ||
    computer.plainHttp;
  const showUpdates = Boolean(desktopBridge()?.update);
  const section =
    (requestedSection === "computer" && !showComputer) ||
    (requestedSection === "messaging" && !messagingEnabled) ||
    (requestedSection === "wallet" && !paymentWalletProvider) ||
    (requestedSection === "updates" && !showUpdates) ||
    (requestedSection === "labs" && labsAvailable.length === 0)
      ? "general"
      : requestedSection;
  const panelBusy = memoryBusy || voiceBusy;
  // Only a space's own page binds to it; every other section, memory included, acts on the
  // space the app is showing.
  const spaceId = section === "space" ? (space?.id ?? null) : undefined;
  const releaseComputerRecovery = useCallback(() => setRecoveryHold(null), []);
  const holdComputerRecovery = useCallback(() => setRecoveryHold({}), []);
  useTimeout(releaseComputerRecovery, recoveryHold ? 4000 : null, recoveryHold);

  useEffect(() => {
    if (section !== "computer") releaseComputerRecovery();
  }, [section, releaseComputerRecovery]);

  useEffect(() => {
    if (section !== "organization") setOrganizationPage("main");
  }, [section]);

  useEffect(() => {
    if (section === "usage") usageRef.current?.focus();
  }, [section]);

  const navItems = useSettingsNavItems({
    messaging: messagingEnabled,
    wallet: Boolean(paymentWalletProvider),
    computer: showComputer,
    updates: showUpdates,
    labs: labsAvailable.length > 0,
  });

  const measureNav = () => {
    if (!nav) return;
    const offset = Math.abs(nav.scrollLeft);
    setNavOverflow({
      previous: offset > 1,
      next: nav.scrollWidth - nav.clientWidth - offset > 1,
    });
  };
  useEventListener(nav, "scroll", measureNav);
  useEffect(() => {
    if (!nav) return;
    const revealSection = () => {
      if (nav.scrollWidth > nav.clientWidth) {
        nav.querySelector<HTMLElement>('[aria-current="page"]')?.scrollIntoView?.({
          block: "nearest",
          inline: "nearest",
        });
      }
      measureNav();
    };
    revealSection();
    const observer =
      typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(revealSection);
    observer?.observe(nav);
    return () => observer?.disconnect();
  }, [
    nav,
    section,
    showComputer,
    messagingEnabled,
    paymentWalletProvider,
    showUpdates,
    i18n.locale,
  ]);

  function scrollSections(direction: number) {
    if (!nav) return;
    const rtl = getComputedStyle(nav).direction === "rtl";
    nav.scrollBy({ left: nav.clientWidth * 0.75 * direction * (rtl ? -1 : 1), behavior: "smooth" });
  }

  const sectionTitle =
    section === "space"
      ? (space?.name ?? t`Space`)
      : (navItems.find((item) => item.id === section)?.label ??
        (section === "general" ? t`General` : t`Settings`));

  const sectionDescription =
    section === "space" ? undefined : navItems.find((item) => item.id === section)?.description;

  const closeLabel =
    section === "models"
      ? t`Close model settings`
      : section === "memory"
        ? t`Close memory settings`
        : section === "voice"
          ? t`Close voice settings`
          : t`Close user settings`;

  // Leaving is immediate, so the URL updates in the same tick; voice readiness refreshes behind it.
  function requestClose() {
    if (panelBusy) return;
    void onVoiceStatusMaybeChanged?.();
    onClose();
  }

  return (
    <Dialog
      open
      onOpenChange={(open, details) => {
        if (open) return;
        if (panelBusy) {
          details.cancel();
          return;
        }
        requestClose();
      }}
    >
      <DialogContent
        ref={panelRef}
        data-testid="user-settings"
        data-settings-section={section}
        showCloseButton={false}
        initialFocus={() =>
          section === "usage" ? (usageRef.current ?? panelRef.current) : panelRef.current
        }
        className="flex h-[min(760px,calc(100%-2rem))] max-h-[calc(100%-2rem)] w-[min(936px,calc(100%-2rem))] flex-col gap-0 overflow-hidden rounded-xl p-0 max-sm:h-dvh max-sm:max-h-dvh max-sm:w-screen max-sm:max-w-full max-sm:rounded-none sm:max-h-[calc(100%-5rem)] sm:max-w-[936px]"
      >
        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          <div className="flex shrink-0 items-center gap-1 border-b border-border px-3 md:contents">
            {/* Reserve arrow space so showing controls does not change the overflow measurement. */}
            <Button
              variant="ghost"
              size="icon-sm"
              className={`shrink-0 md:hidden ${navOverflow.previous || navOverflow.next ? "" : "invisible"}`}
              aria-label={t`Previous settings sections`}
              disabled={!navOverflow.previous || panelBusy}
              onClick={() => scrollSections(-1)}
            >
              <ChevronLeft className="rtl:rotate-180" />
            </Button>
            <nav
              ref={setNav}
              data-testid="settings-nav"
              aria-label={t`Settings`}
              className="flex min-w-0 flex-1 flex-row gap-1 overflow-x-auto py-3 md:w-[200px] md:shrink-0 md:flex-none md:flex-col md:overflow-y-auto md:border-e md:border-border md:bg-sidebar md:px-3 md:py-4"
            >
              {navItems.map((item) => {
                const Icon = item.icon;
                // A space's page is reached from Spaces, so Spaces stays marked.
                const active = item.id === (section === "space" ? "spaces" : section);
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={`settings-nav-${item.id}`}
                    aria-current={active ? "page" : undefined}
                    disabled={panelBusy}
                    onClick={() => onSectionChange(item.id)}
                    className={`flex shrink-0 items-center min-h-11 gap-2 rounded-full px-3 py-2 text-start md:min-h-10 text-body transition-colors disabled:pointer-events-none disabled:opacity-50 ${
                      active
                        ? "bg-accent font-semibold text-accent-foreground [&_svg]:text-link"
                        : "text-muted-foreground hover:bg-accent hover:text-foreground"
                    }`}
                  >
                    <Icon className="size-5 shrink-0" strokeWidth={1.6} aria-hidden />
                    <span className="whitespace-nowrap md:whitespace-normal md:wrap-anywhere">
                      {item.label}
                    </span>
                  </button>
                );
              })}
            </nav>
            <Button
              variant="ghost"
              size="icon-sm"
              className={`shrink-0 md:hidden ${navOverflow.previous || navOverflow.next ? "" : "invisible"}`}
              aria-label={t`Next settings sections`}
              disabled={!navOverflow.next || panelBusy}
              onClick={() => scrollSections(1)}
            >
              <ChevronRight className="rtl:rotate-180" />
            </Button>
          </div>

          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <div
              data-testid="settings-header"
              className="flex shrink-0 items-start justify-between gap-4 border-b border-border px-4 py-4 sm:px-8 sm:py-6"
            >
              <div className="flex min-w-0 items-center gap-2">
                {section === "space" ? (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="-ms-2 shrink-0"
                    aria-label={t`Back`}
                    disabled={panelBusy}
                    onClick={() => onSectionChange("spaces")}
                  >
                    <ChevronLeft className="rtl:rotate-180" />
                  </Button>
                ) : null}
                <div className="min-w-0">
                  <DialogTitle className="wrap-anywhere text-heading3 font-semibold text-foreground">
                    {sectionTitle}
                  </DialogTitle>
                  {sectionDescription ? (
                    <DialogDescription className="mt-1 text-body text-muted-foreground">
                      {sectionDescription}
                    </DialogDescription>
                  ) : null}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {section === "organization" && organizationPage === "main" ? (
                  <OrganizationOptionsMenu onActivityLog={() => setOrganizationPage("log")} />
                ) : null}
                <DialogClose
                  aria-label={closeLabel}
                  disabled={panelBusy}
                  render={<Button variant="ghost" size="icon-sm" />}
                >
                  <XIcon />
                </DialogClose>
              </div>
            </div>

            <SpaceRpcProvider spaceId={spaceId}>
              <div
                key={spaceId ?? "selected"}
                data-testid="settings-scroll"
                className={`min-h-0 flex-1 ${
                  section === "memory"
                    ? "flex flex-col overflow-hidden"
                    : "rk-scroll overflow-y-auto overscroll-contain p-4 sm:px-8 sm:pt-6 sm:pb-8"
                }`}
              >
                {/* Memory scrolls its own body and applies the same width there; Usage's table needs the room. */}
                <div
                  className={
                    section === "memory" || section === "usage"
                      ? "contents"
                      : SETTINGS_CONTENT_WIDTH
                  }
                >
                  {section === "general" ? (
                    <GeneralSettingsPanels
                      email={email}
                      name={name}
                      onNameSaved={onNameSaved}
                      timezone={timezone}
                      onTimezoneChange={onTimezoneChange}
                      botAvatarSet={botAvatarSet}
                      onBotAvatarSetChange={onBotAvatarSetChange}
                      onAccountImported={onAccountImported}
                    />
                  ) : null}
                  {section === "spaces" ? (
                    <SpacesSettingsPanel
                      spaces={spaces}
                      onOpenSpace={(spaceId) => onOpenSpace?.(spaceId)}
                      onNewSpace={onNewSpace}
                    />
                  ) : null}
                  {section === "space" && space ? (
                    <SpaceSettingsPanel
                      key={space.id}
                      space={space}
                      lone={spaces.length <= 1}
                      onRename={(name, client) =>
                        onRenameSpace?.(space.id, name, client) ?? Promise.resolve()
                      }
                      onDelete={() => onDeleteSpace?.(space.id) ?? Promise.resolve()}
                      onLeft={(activeSpaceId) => onLeftSpace?.(space.id, activeSpaceId)}
                      onClose={requestClose}
                      onBusyChange={setVoiceBusy}
                    />
                  ) : null}
                  {section === "organization" ? (
                    <OrganizationSettingsPanel
                      page={organizationPage}
                      onPageChange={setOrganizationPage}
                      onBusyChange={setVoiceBusy}
                    />
                  ) : null}
                  {section === "confirmations" ? <ApprovalRulesSettings scope="account" /> : null}
                  {section === "vault" ? <VaultSettings scope="account" /> : null}
                  {section === "specialists" ? <SpecialistProfilesSettings /> : null}
                  {section === "messaging" && messagingEnabled ? <MessagingSettingsPanel /> : null}
                  {section === "wallet" && paymentWalletProvider ? (
                    <PaymentWalletSettingsPanel provider={paymentWalletProvider} />
                  ) : null}
                  {section === "usage" ? (
                    <>
                      <ProviderUsage />
                      <UsageSettingsPanel panelRef={usageRef} />
                    </>
                  ) : null}
                  {section === "computer" && showComputer ? (
                    <div className="space-y-8">
                      {showComputerSetup ? (
                        <ComputerSettingsPanel
                          sandboxProvider={sandboxProvider}
                          onSandboxProviderChange={(next) => {
                            onSandboxProviderChange?.(next);
                            holdComputerRecovery();
                          }}
                          onRecoveryDismissed={releaseComputerRecovery}
                          canConfigureComputers={canConfigureComputers}
                          computerSettingsEnabled={computerSettingsEnabled}
                        />
                      ) : null}
                      <CloudComputerSizes cloud={cloud} />
                      <ComputerDeviceSettings computer={computer} />
                      {checkingComputers &&
                      (!showComputerSetup ||
                        cloud.errorUpdateCount > 0 ||
                        devices.errorUpdateCount > 0) ? (
                        <Spinner
                          aria-label={t`Loading computers…`}
                          className="text-muted-foreground"
                        />
                      ) : null}
                    </div>
                  ) : null}
                  {section === "labs" ? (
                    <LabsSettingsPanel
                      labs={labs}
                      available={labsAvailable}
                      onLabsChange={onLabsChange}
                    />
                  ) : null}
                  {section === "updates" && showUpdates ? <UpdatesSettingsPanel /> : null}
                  {section === "models" ? (
                    <ModelSettingsOverlay embedded scope="account" onClose={requestClose} />
                  ) : null}
                  {section === "memory" ? (
                    <MemorySettingsOverlay
                      embedded
                      onClose={requestClose}
                      config={memoryConfig}
                      onConfigChange={onMemoryConfigChange}
                      onBusyChange={setMemoryBusy}
                    />
                  ) : null}
                  {section === "voice" ? (
                    <VoiceSettingsOverlay
                      embedded
                      scope="account"
                      onClose={requestClose}
                      onBusyChange={setVoiceBusy}
                    />
                  ) : null}
                </div>
              </div>
            </SpaceRpcProvider>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
