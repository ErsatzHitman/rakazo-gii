import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { destinationForPathname } from "./drawer-destinations";

const appDirectory = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../app");

function routePathnames(directory: string, prefix = ""): string[] {
  return readdirSync(path.join(appDirectory, directory), { withFileTypes: true }).flatMap(
    (entry) => {
      const relative = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        return routePathnames(
          relative,
          entry.name.startsWith("(") ? prefix : `${prefix}/${entry.name}`,
        );
      }
      return /\.tsx$/.test(entry.name) ? [`${prefix}/${entry.name.replace(/\.tsx$/, "")}`] : [];
    },
  );
}

it("only names routes that exist in the app", () => {
  expect(existsSync(appDirectory)).toBe(true);
  const routes = new Set(routePathnames("."));
  const named = [
    "/specialists",
    "/specialist",
    "/board",
    "/new-ticket",
    "/meetings",
    "/meeting-calendar",
    "/meeting-transcript",
    "/routines",
    "/routine",
    "/routine-runs",
    "/pages",
    "/page-review",
    "/shared-pages",
    "/page-share",
    "/artifacts",
    "/artifact",
    "/integrations",
    "/mcp-server",
    "/skills",
    "/skill",
    "/plugin",
    "/tool-source",
  ];
  expect(named.filter((pathname) => !routes.has(pathname))).toEqual([]);
  expect(named.filter((pathname) => destinationForPathname(pathname, "android") === null)).toEqual(
    [],
  );
});
