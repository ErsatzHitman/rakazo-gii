import { access } from "node:fs/promises";
import path from "node:path";
import type { Page } from "@playwright/test";

export async function openBenchmarkSignup(page: Pick<Page, "waitForURL" | "goto">, origin: string) {
  // firstWindow can return before the app's initial navigation commits.
  await page.waitForURL((url) => url.origin === origin);
  await page.goto(`${origin}/sign-up`);
}

// electron-builder --dir omits the architecture suffix only for its default (x64).
export async function desktopPackage(out: string, platform: NodeJS.Platform, arch: string) {
  const suffix = arch === "x64" ? "" : `-${arch}`;
  let directory: string;
  let executablePath: string;
  if (platform === "darwin") {
    directory = path.join(out, `mac${suffix}`, "Rakazo.app");
    executablePath = path.join(directory, "Contents", "MacOS", "Rakazo");
  } else if (platform === "win32" || platform === "linux") {
    const windows = platform === "win32";
    directory = path.join(out, `${windows ? "win" : "linux"}${suffix}-unpacked`);
    executablePath = path.join(directory, windows ? "Rakazo.exe" : "rakazo");
  } else {
    throw new Error(`Unsupported desktop benchmark platform: ${platform}`);
  }
  await access(executablePath);
  return { directory, executablePath };
}
