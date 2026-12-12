// Folding or unfolding can change the window density. Without these flags Android recreates
// MainActivity and the React root loses its state. React Native still receives
// onConfigurationChanged, so layout code keeps reacting.
const { withAndroidManifest } = require("expo/config-plugins");

const FLAGS = ["density", "navigation"];

function mergeConfigChanges(value) {
  const tokens = value ? value.split("|") : [];
  for (const flag of FLAGS) if (!tokens.includes(flag)) tokens.push(flag);
  return tokens.join("|");
}

function addFoldConfigChanges(manifest) {
  const main = manifest.application?.[0]?.activity?.find(
    (a) => a.$["android:name"] === ".MainActivity",
  );
  if (!main) throw new Error("with-android-fold-config-changes: the manifest has no MainActivity.");
  main.$["android:configChanges"] = mergeConfigChanges(main.$["android:configChanges"]);
  return manifest;
}

function withAndroidFoldConfigChanges(config) {
  return withAndroidManifest(config, (cfg) => {
    addFoldConfigChanges(cfg.modResults.manifest);
    return cfg;
  });
}

module.exports = withAndroidFoldConfigChanges;
module.exports.mergeConfigChanges = mergeConfigChanges;
module.exports.addFoldConfigChanges = addFoldConfigChanges;
