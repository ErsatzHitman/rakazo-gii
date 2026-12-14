import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { deferred, flush } from "@rakazo/core/test-async";
import { expect, it, vi } from "vitest";
import { desktopPackage, openBenchmarkSignup } from "./desktop-launch.js";

it("launches and measures the host package even when other builder outputs are present", async () => {
  const out = await mkdtemp(path.join(tmpdir(), "desktop-packages-"));
  try {
    const builds = [
      ["darwin", "arm64", "mac-arm64/Rakazo.app", "Contents/MacOS/Rakazo"],
      ["win32", "x64", "win-unpacked", "Rakazo.exe"],
      ["linux", "x64", "linux-unpacked", "rakazo"],
    ] as const;
    for (const [, , folder, binary] of builds) {
      const file = path.join(out, folder, binary);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, "");
    }
    for (const [platform, arch, folder, binary] of builds) {
      await expect(desktopPackage(out, platform, arch)).resolves.toEqual({
        directory: path.join(out, folder),
        executablePath: path.join(out, folder, binary),
      });
    }
    await expect(desktopPackage(out, "linux", "arm64")).rejects.toMatchObject({ code: "ENOENT" });
  } finally {
    await rm(out, { recursive: true, force: true });
  }
});

it("holds signup until the app has navigated to the benchmark origin", async () => {
  const origin = "http://127.0.0.1:55400";
  const ready = deferred();
  const goto = vi.fn(async () => null);
  const signup = openBenchmarkSignup(
    {
      waitForURL: async (matches) => {
        if (typeof matches !== "function") throw new Error("Expected an origin predicate");
        expect(matches(new URL("about:blank"))).toBe(false);
        expect(matches(new URL("http://127.0.0.1:55401/"))).toBe(false);
        expect(matches(new URL(`${origin}/sign-in`))).toBe(true);
        await ready.promise;
      },
      goto,
    },
    origin,
  );
  await flush();
  expect(goto).not.toHaveBeenCalled();
  ready.resolve();
  await signup;
  expect(goto).toHaveBeenCalledWith(`${origin}/sign-up`);
});
