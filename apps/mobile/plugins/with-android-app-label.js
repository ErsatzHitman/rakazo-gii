const { AndroidConfig, withStringsXml } = require("expo/config-plugins");

// The launcher and notification header share app_name. Expo's name also sets native project names.
module.exports = function withAndroidAppLabel(config) {
  const profile = process.env.EAS_BUILD_PROFILE;
  if (profile && profile !== "preview" && profile !== "development") return config;

  return withStringsXml(config, (cfg) => {
    const label = AndroidConfig.Resources.buildResourceItem({
      name: "app_name",
      value: "GII Atlas",
    });
    cfg.modResults = AndroidConfig.Strings.setStringItem([label], cfg.modResults);
    return cfg;
  });
};
