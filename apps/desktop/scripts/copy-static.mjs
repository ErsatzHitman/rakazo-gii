import { copyFile, mkdir, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

// tsc only emits the TypeScript sources; the preload bridges and the setup
// window's static assets have to be copied into dist alongside them.
const STATIC_FILES = [
  "preload/preload.cjs",
  "preload/setup-preload.cjs",
  "preload/page-app-preload.cjs",
  "page-app-renderer/page-app-shell.html",
  "page-app-renderer/page-app-shell.css",
  "page-app-renderer/page-app-shell.js",
  "setup-renderer/setup.html",
  "setup-renderer/setup.css",
  "setup-renderer/setup.js",
];
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");

const tokens = path.resolve(root, "../../packages/ui-tokens");
const fonts = (await readdir(path.join(tokens, "fonts"))).filter(
  (file) => file.endsWith(".woff2") || file.endsWith("-OFL.txt"),
);

// Preserve the relative font URLs used by the shared stylesheet.
await mkdir(path.join(dist, "ui"), { recursive: true });
await mkdir(path.join(dist, "fonts"), { recursive: true });
await Promise.all([
  ...STATIC_FILES.map((file) =>
    copyFile(path.join(root, "src", file), path.join(dist, path.basename(file))),
  ),
  copyFile(path.join(tokens, "src/tokens.css"), path.join(dist, "tokens.css")),
  copyFile(path.join(tokens, "src/fonts.css"), path.join(dist, "ui/fonts.css")),
  ...fonts.map((file) =>
    copyFile(path.join(tokens, "fonts", file), path.join(dist, "fonts", file)),
  ),
]);
