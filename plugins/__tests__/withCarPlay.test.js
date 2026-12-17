const fs = require('fs');
const path = require('path');
const { applyEntitlementsPatch, applyInfoPlistPatch } = require('../withCarPlay');

describe('withCarPlay config plugin', () => {
  describe('applyEntitlementsPatch', () => {
    it('adds com.apple.developer.carplay-audio without removing existing entitlements', () => {
      const result = applyEntitlementsPatch({
        'aps-environment': 'production',
      });

      expect(result).toEqual({
        'aps-environment': 'production',
        'com.apple.developer.carplay-audio': true,
      });
    });
  });

  describe('applyInfoPlistPatch', () => {
    const createSdk58InfoPlist = () => ({
      CFBundleDisplayName: 'WeBeRadioApp',
      UIBackgroundModes: ['remote-notification'],
      UIApplicationSceneManifest: {
        UIApplicationSupportsMultipleScenes: false,
        UISceneConfigurations: {
          UIWindowSceneSessionRoleApplication: [
            {
              UISceneConfigurationName: 'Default Configuration',
              UISceneDelegateClassName: '$(PRODUCT_MODULE_NAME).SceneDelegate',
            },
          ],
        },
      },
    });

    it('preserves UIWindowSceneSessionRoleApplication and adds CPTemplateApplicationSceneSessionRoleApplication', () => {
      const result = applyInfoPlistPatch(createSdk58InfoPlist());

      expect(result.UIBackgroundModes).toEqual(['remote-notification', 'audio']);
      expect(result.UIApplicationSceneManifest.UIApplicationSupportsMultipleScenes).toBe(true);
      expect(
        result.UIApplicationSceneManifest.UISceneConfigurations.UIWindowSceneSessionRoleApplication
      ).toEqual([
        {
          UISceneConfigurationName: 'Default Configuration',
          UISceneDelegateClassName: '$(PRODUCT_MODULE_NAME).SceneDelegate',
        },
      ]);
      expect(
        result.UIApplicationSceneManifest.UISceneConfigurations
          .CPTemplateApplicationSceneSessionRoleApplication
      ).toEqual([
        {
          UISceneClassName: 'CPTemplateApplicationScene',
          UISceneConfigurationName: 'WeBeCarPlayConfiguration',
          UISceneDelegateClassName: 'WeBeCarPlaySceneDelegate',
        },
      ]);
    });

    it('is idempotent across repeated invocations', () => {
      const once = applyInfoPlistPatch({ UIBackgroundModes: ['audio'] });
      const twice = applyInfoPlistPatch(once);

      expect(twice.UIBackgroundModes).toEqual(['audio']);
      expect(
        twice.UIApplicationSceneManifest.UISceneConfigurations
          .CPTemplateApplicationSceneSessionRoleApplication
      ).toHaveLength(1);
    });
  });

  describe('native CarPlay Swift catalog & parser resilience', () => {
    const iosBridgeRoot = path.resolve(
      __dirname,
      '..',
      '..',
      'modules',
      'webe-audio-bridge',
      'ios'
    );

    it('filters unplayable podcasts, schools, and episodes upstream in WeBeCarPlayCatalog.swift', () => {
      const catalogSource = fs.readFileSync(
        path.join(iosBridgeRoot, 'WeBeCarPlayCatalog.swift'),
        'utf8'
      );
      const podcastAndSchoolMatches =
        catalogSource.match(/filters%5Bepisodes%5D%5Baudio%5D%5Bid%5D%5B%24notNull%5D=true/g) ?? [];
      expect(podcastAndSchoolMatches.length).toBeGreaterThanOrEqual(2);
      expect(catalogSource).toContain('filters%5Baudio%5D%5Bid%5D%5B%24notNull%5D=true');
    });

    it('validates normalized path and URL host in WeBeCarPlayModels.swift', () => {
      const modelsSource = fs.readFileSync(
        path.join(iosBridgeRoot, 'WeBeCarPlayModels.swift'),
        'utf8'
      );
      expect(modelsSource).toContain('guard !normalizedPath.isEmpty else { return nil }');
      expect(modelsSource).toContain('let host = parsed.host');
    });
  });
});
