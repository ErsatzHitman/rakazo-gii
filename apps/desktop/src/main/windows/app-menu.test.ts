import { EventEmitter } from "node:events";
import { deferred, flush } from "@rakazo/core/test-async";
import type { BrowserWindow, MenuItemConstructorOptions } from "electron";
import { afterEach, describe, expect, it, vi } from "vitest";
import { desktop } from "../desktop-state.js";
import { DesktopUpdateController } from "../updates/auto-update.js";
import { applicationMenuInstaller, installUpdate } from "./app-menu.js";

const mocks = vi.hoisted(() => ({
  template: [] as MenuItemConstructorOptions[],
  showMessageBox: vi.fn(),
  leftBehindStopSettled: vi.fn<() => Promise<unknown> | null>(),
}));
vi.mock("electron", () => ({
  app: { name: "Rakazo" },
  dialog: { showMessageBox: mocks.showMessageBox },
  Menu: {
    buildFromTemplate: (template: MenuItemConstructorOptions[]) => {
      mocks.template = template;
      return {};
    },
    setApplicationMenu: () => {},
  },
}));
vi.mock("../i18n.js", () => ({ t: (text: string) => text, desktopLocale: () => "en" }));
vi.mock("../setup/setup-window.js", () => ({
  leftBehindStopSettled: mocks.leftBehindStopSettled,
  showSetupWindow: vi.fn(),
}));
vi.mock("../this-computer/stop-local-stack.js", () => ({
  quitAndStopBotsItem: () => ({ visible: false }),
}));
vi.mock("../system/monitoring.js", () => ({ reportDesktopError: vi.fn() }));
vi.mock("./app-window.js", () => ({ remoteServerOrigin: () => null }));

const updaterEnvironment = { packaged: true, version: "0.16.0" };

function item(label: string, items = mocks.template): MenuItemConstructorOptions | undefined {
  for (const entry of items) {
    if (entry.label === label) return entry;
    const found = Array.isArray(entry.submenu) ? item(label, entry.submenu) : undefined;
    if (found) return found;
  }
  return undefined;
}

function windowStub(options: { visible?: boolean; minimized?: boolean } = {}) {
  const { visible = false, minimized = false } = options;
  return {
    isDestroyed: () => false,
    isVisible: () => visible,
    isMinimized: () => minimized,
    show: vi.fn(),
    focus: vi.fn(),
    webContents: { send: vi.fn() },
  };
}

afterEach(() => {
  desktop.mainWindow = null;
  desktop.setupWindow = null;
  desktop.desktopUpdater = undefined as never;
  desktop.quitting = false;
  mocks.leftBehindStopSettled.mockReset();
  mocks.showMessageBox.mockReset();
});

describe("the Settings menu item", () => {
  function choose(win: ReturnType<typeof windowStub>) {
    desktop.mainWindow = win as unknown as BrowserWindow;
    desktop.localStack = { managedStackRunning: () => false } as typeof desktop.localStack;
    applicationMenuInstaller({
      revokeLocalComputerAccess: async () => {},
      updaterEnvironment,
    })();
    item("Settings…")!.click!(undefined as never, undefined, {} as never);
  }

  it("brings a closed app window back before opening Settings in it", () => {
    const win = windowStub();
    choose(win);
    expect(win.show).toHaveBeenCalledOnce();
    expect(win.webContents.send).toHaveBeenCalledWith("desktop.settings.open");
  });

  it("leaves the app window behind an open setup window", () => {
    desktop.setupWindow = { isDestroyed: () => false } as unknown as BrowserWindow;
    const win = windowStub();
    choose(win);
    expect(win.show).not.toHaveBeenCalled();
  });
});

describe("the Check for Updates menu item", () => {
  const idleState = {
    phase: "idle" as const,
    currentVersion: "0.16.0",
    availableVersion: null,
    percent: null,
    message: null,
  };

  async function checkForUpdates() {
    desktop.localStack = { managedStackRunning: () => false } as typeof desktop.localStack;
    desktop.desktopUpdater = {
      state: () => idleState,
      check: vi.fn(async () => idleState),
    } as unknown as typeof desktop.desktopUpdater;
    mocks.showMessageBox.mockResolvedValue({ response: 0, checkboxChecked: false });
    applicationMenuInstaller({
      revokeLocalComputerAccess: async () => {},
      updaterEnvironment,
    })();
    item("Check for Updates…")!.click!(undefined as never, undefined, {} as never);
    await vi.waitFor(() => expect(mocks.showMessageBox).toHaveBeenCalledOnce());
    // Let runMenuUpdateCheck clear its in-flight guard before the next test.
    await flush();
  }

  it("shows a standalone alert when the app window is hidden after closing on macOS", async () => {
    desktop.mainWindow = windowStub({ visible: false }) as unknown as BrowserWindow;
    await checkForUpdates();
    expect(mocks.showMessageBox).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ message: "Rakazo is up to date." }),
    );
  });

  it("attaches the alert to an open setup window instead of the hidden app window", async () => {
    const setup = windowStub({ visible: true }) as unknown as BrowserWindow;
    desktop.setupWindow = setup;
    desktop.mainWindow = windowStub({ visible: false }) as unknown as BrowserWindow;
    await checkForUpdates();
    expect(mocks.showMessageBox).toHaveBeenCalledExactlyOnceWith(
      setup,
      expect.objectContaining({ message: "Rakazo is up to date." }),
    );
  });

  it("shows a standalone alert when the app window is minimized", async () => {
    desktop.mainWindow = windowStub({
      visible: true,
      minimized: true,
    }) as unknown as BrowserWindow;
    await checkForUpdates();
    expect(mocks.showMessageBox).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ message: "Rakazo is up to date." }),
    );
  });

  it("attaches the alert to the visible app window", async () => {
    const main = windowStub({ visible: true }) as unknown as BrowserWindow;
    desktop.mainWindow = main;
    await checkForUpdates();
    expect(mocks.showMessageBox).toHaveBeenCalledExactlyOnceWith(
      main,
      expect.objectContaining({ message: "Rakazo is up to date." }),
    );
  });
});

describe("Restart to Update from the menu", () => {
  async function readyMenu() {
    const events = new EventEmitter();
    const quitAndInstall = vi.fn();
    desktop.desktopUpdater = new DesktopUpdateController(
      updaterEnvironment,
      async () => ({
        autoDownload: true,
        autoInstallOnAppQuit: false,
        autoRunAppAfterInstall: true,
        allowDowngrade: false,
        allowPrerelease: false,
        disableWebInstaller: true,
        on: events.on.bind(events),
        checkForUpdates: async () => {},
        downloadUpdate: async () => {},
        quitAndInstall,
      }),
      undefined,
      () => {
        desktop.quitting = false;
      },
    );
    await desktop.desktopUpdater.check(false);
    events.emit("update-downloaded", { version: "0.17.0" });
    desktop.localStack = { managedStackRunning: () => false } as typeof desktop.localStack;
    mocks.showMessageBox.mockResolvedValue({ response: 0 });
    applicationMenuInstaller({ revokeLocalComputerAccess: async () => {}, updaterEnvironment })();
    const restart = async () => {
      item("Restart to Update…")!.click!(undefined as never, undefined, {} as never);
      await flush();
    };
    return { events, quitAndInstall, restart };
  }

  it("warns once when staging fails after Restart returned, and permits a fresh retry", async () => {
    const { events, quitAndInstall, restart } = await readyMenu();
    await restart();
    expect(quitAndInstall).toHaveBeenCalledOnce();
    expect(mocks.showMessageBox).toHaveBeenCalledOnce();
    const warning = deferred<{ response: number }>();
    mocks.showMessageBox.mockReturnValueOnce(warning.promise);
    events.emit("error", new Error("ENOSPC"));
    events.emit("error", new Error("duplicate error"));
    await restart();
    warning.resolve({ response: 1 });
    await flush();
    expect(mocks.showMessageBox).toHaveBeenCalledTimes(2);
    expect(mocks.showMessageBox).toHaveBeenLastCalledWith({
      type: "warning",
      message: "Could not install the update.",
      detail: "Free up disk space to install updates.",
    });
    await restart();
    expect(quitAndInstall).toHaveBeenCalledTimes(2);
    events.emit("error", new Error("ENOSPC"));
    await flush();
    expect(mocks.showMessageBox).toHaveBeenCalledTimes(4);
  });

  it("warns once for a synchronous failure and leaves a renderer retry to the renderer", async () => {
    const { events, quitAndInstall, restart } = await readyMenu();
    quitAndInstall.mockImplementationOnce(() => {
      throw new Error("ENOSPC");
    });
    await restart();
    expect(mocks.showMessageBox).toHaveBeenCalledTimes(2);
    expect(mocks.showMessageBox).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: "warning" }),
    );
    await installUpdate();
    expect(quitAndInstall).toHaveBeenCalledTimes(2);
    events.emit("error", new Error("ENOSPC"));
    await flush();
    expect(mocks.showMessageBox).toHaveBeenCalledTimes(2);
  });
});

it("waits for a pending stack stop before installing an update", async () => {
  const stopped = deferred<void>();
  const ready = {
    phase: "ready",
    currentVersion: "0.16.0",
    availableVersion: "0.17.0",
    percent: null,
    message: null,
  } as const;
  const install = vi.fn(async () => ready);
  desktop.desktopUpdater = {
    state: () => ready,
    installedElsewhere: () => false,
    install,
  } as unknown as typeof desktop.desktopUpdater;
  mocks.leftBehindStopSettled.mockReturnValue(stopped.promise);
  const installing = installUpdate();
  expect(install).not.toHaveBeenCalled();
  stopped.resolve();
  await installing;
  expect(install).toHaveBeenCalledOnce();
});
