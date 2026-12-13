const { createRunOncePlugin, withEntitlementsPlist, withInfoPlist } = require('expo/config-plugins');

const CARPLAY_AUDIO_ENTITLEMENT = 'com.apple.developer.carplay-audio';
const CARPLAY_SCENE_ROLE = 'CPTemplateApplicationSceneSessionRoleApplication';
const CARPLAY_SCENE_CONFIG = {
  UISceneClassName: 'CPTemplateApplicationScene',
  UISceneConfigurationName: 'WeBeCarPlayConfiguration',
  UISceneDelegateClassName: 'WeBeCarPlaySceneDelegate',
};

/**
 * Enable the approved Apple CarPlay Audio App entitlement without disturbing
 * existing entitlements (such as aps-environment).
 */
function applyEntitlementsPatch(entitlements) {
  const next = entitlements && typeof entitlements === 'object' ? entitlements : {};
  next[CARPLAY_AUDIO_ENTITLEMENT] = true;
  return next;
}

/**
 * Configure iOS Info.plist for CarPlay audio scenes while preserving existing
 * UIBackgroundModes and UIApplicationSceneManifest.UIWindowSceneSessionRoleApplication
 * (required by Expo SDK 58 SceneDelegate).
 */
function applyInfoPlistPatch(infoPlist) {
  const next = infoPlist && typeof infoPlist === 'object' ? infoPlist : {};

  const backgroundModes = Array.isArray(next.UIBackgroundModes)
    ? [...next.UIBackgroundModes]
    : [];
  if (!backgroundModes.includes('audio')) {
    backgroundModes.push('audio');
  }
  next.UIBackgroundModes = backgroundModes;

  const sceneManifest =
    next.UIApplicationSceneManifest && typeof next.UIApplicationSceneManifest === 'object'
      ? { ...next.UIApplicationSceneManifest }
      : {};
  sceneManifest.UIApplicationSupportsMultipleScenes = true;

  const sceneConfigs =
    sceneManifest.UISceneConfigurations && typeof sceneManifest.UISceneConfigurations === 'object'
      ? { ...sceneManifest.UISceneConfigurations }
      : {};

  const existingCarPlayConfigs = Array.isArray(sceneConfigs[CARPLAY_SCENE_ROLE])
    ? [...sceneConfigs[CARPLAY_SCENE_ROLE]]
    : [];
  const existingIdx = existingCarPlayConfigs.findIndex(
    (entry) =>
      entry?.UISceneConfigurationName === CARPLAY_SCENE_CONFIG.UISceneConfigurationName ||
      entry?.UISceneDelegateClassName === CARPLAY_SCENE_CONFIG.UISceneDelegateClassName
  );
  if (existingIdx >= 0) {
    existingCarPlayConfigs[existingIdx] = { ...CARPLAY_SCENE_CONFIG };
  } else {
    existingCarPlayConfigs.push({ ...CARPLAY_SCENE_CONFIG });
  }

  sceneConfigs[CARPLAY_SCENE_ROLE] = existingCarPlayConfigs;
  sceneManifest.UISceneConfigurations = sceneConfigs;
  next.UIApplicationSceneManifest = sceneManifest;

  return next;
}

const withCarPlay = (config) => {
  config = withEntitlementsPlist(config, (entitlementsConfig) => {
    entitlementsConfig.modResults = applyEntitlementsPatch(entitlementsConfig.modResults);
    return entitlementsConfig;
  });

  config = withInfoPlist(config, (infoPlistConfig) => {
    infoPlistConfig.modResults = applyInfoPlistPatch(infoPlistConfig.modResults);
    return infoPlistConfig;
  });

  return config;
};

const plugin = createRunOncePlugin(withCarPlay, 'withCarPlay', '1.0.0');
plugin.applyEntitlementsPatch = applyEntitlementsPatch;
plugin.applyInfoPlistPatch = applyInfoPlistPatch;
module.exports = plugin;
