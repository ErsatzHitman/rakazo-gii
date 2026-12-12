import { expect, it } from "vitest";
import { addFoldConfigChanges, mergeConfigChanges } from "./with-android-fold-config-changes.js";

const expoTemplate =
  "keyboard|keyboardHidden|orientation|screenSize|screenLayout|uiMode|smallestScreenSize|assetsPaths|locale|layoutDirection";

const activity = (name, configChanges) => ({
  $: {
    "android:name": name,
    ...(configChanges === undefined ? {} : { "android:configChanges": configChanges }),
  },
});

it("appends density and navigation after the existing flags", () => {
  expect(mergeConfigChanges(expoTemplate)).toBe(`${expoTemplate}|density|navigation`);
});

it("adds only the flags that are missing and is a no-op the second time", () => {
  const once = mergeConfigChanges("orientation|density");
  expect(once).toBe("orientation|density|navigation");
  expect(mergeConfigChanges(once)).toBe(once);
});

it("gives an activity without the attribute just the new flags", () => {
  const manifest = { application: [{ activity: [activity(".MainActivity")] }] };
  addFoldConfigChanges(manifest);
  expect(manifest.application[0].activity[0].$["android:configChanges"]).toBe("density|navigation");
});

it("leaves other activities alone", () => {
  const other = activity(".OtherActivity", "orientation");
  const manifest = {
    application: [{ activity: [other, activity(".MainActivity", expoTemplate)] }],
  };
  addFoldConfigChanges(manifest);
  expect(other.$["android:configChanges"]).toBe("orientation");
  expect(manifest.application[0].activity[1].$["android:configChanges"]).toBe(
    `${expoTemplate}|density|navigation`,
  );
});

it("fails prebuild when the manifest has no MainActivity", () => {
  expect(() => addFoldConfigChanges({ application: [{ activity: [activity(".Other")] }] })).toThrow(
    "with-android-fold-config-changes: the manifest has no MainActivity.",
  );
  expect(() => addFoldConfigChanges({})).toThrow(/no MainActivity/);
});
