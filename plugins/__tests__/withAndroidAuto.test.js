const fs = require('fs');
const path = require('path');
const {
  applyManifestPatch,
  applyAppBuildGradlePatch,
  applyProguardRulesPatch,
} = require('../withAndroidAuto');

describe('withAndroidAuto config plugin', () => {
  describe('applyManifestPatch', () => {
    const createBaseManifest = () => ({
      manifest: {
        application: [
          {
            $: { 'android:name': '.MainApplication' },
            activity: [
              {
                $: { 'android:name': '.MainActivity' },
                'intent-filter': [
                  {
                    action: [{ $: { 'android:name': 'android.intent.action.MAIN' } }],
                    category: [{ $: { 'android:name': 'android.intent.category.LAUNCHER' } }],
                  },
                ],
              },
            ],
            service: [
              {
                $: {
                  'android:name': 'expo.modules.audio.service.AudioControlsService',
                  'android:exported': 'false',
                  'android:foregroundServiceType': 'mediaPlayback',
                },
                'intent-filter': [
                  {
                    action: [{ $: { 'android:name': 'androidx.media3.session.MediaSessionService' } }],
                  },
                ],
              },
            ],
          },
        ],
      },
    });

    it('adds Android Auto metadata, exported MediaLibraryService, and artwork ContentProvider without disturbing AudioControlsService', () => {
      const manifest = applyManifestPatch(createBaseManifest());
      const app = manifest.manifest.application[0];

      const carAppMeta = app['meta-data'].find(
        (m) => m.$['android:name'] === 'com.google.android.gms.car.application'
      );
      expect(carAppMeta.$['android:resource']).toBe('@xml/automotive_app_desc');

      const iconMeta = app['meta-data'].find(
        (m) => m.$['android:name'] === 'com.google.android.gms.car.notification.SmallIcon'
      );
      expect(iconMeta.$['android:resource']).toBe('@drawable/ic_auto_notification');

      const autoService = app.service.find(
        (s) => s.$['android:name'] === 'radio.webe.app.auto.WeBeAutoMediaService'
      );
      expect(autoService).toBeDefined();
      expect(autoService.$['android:exported']).toBe('true');
      expect(autoService.$['android:foregroundServiceType']).toBe('mediaPlayback');
      const actions = autoService['intent-filter'][0].action.map((a) => a.$['android:name']);
      expect(actions).toEqual([
        'androidx.media3.session.MediaLibraryService',
        'android.media.browse.MediaBrowserService',
      ]);

      const expoAudioService = app.service.find(
        (s) => s.$['android:name'] === 'expo.modules.audio.service.AudioControlsService'
      );
      expect(expoAudioService).toBeDefined();
      expect(expoAudioService.$['android:exported']).toBe('false');

      const provider = app.provider.find(
        (p) => p.$['android:name'] === 'radio.webe.app.auto.WeBeArtworkContentProvider'
      );
      expect(provider).toBeDefined();
      expect(provider.$['android:authorities']).toBe('${applicationId}.auto.artwork');
      expect(provider.$['android:exported']).toBe('true');
      expect(provider.$['android:grantUriPermissions']).toBe('true');

      const mainActivity = app.activity.find((a) => a.$['android:name'] === '.MainActivity');
      const searchFilters = mainActivity['intent-filter'].filter((filter) =>
        (filter.action ?? []).some(
          (action) => action.$['android:name'] === 'android.media.action.MEDIA_PLAY_FROM_SEARCH'
        )
      );
      expect(searchFilters).toHaveLength(1);
      const searchCategories = searchFilters[0].category.map((c) => c.$['android:name']);
      expect(searchCategories).toContain('android.intent.category.DEFAULT');
    });

    it('is idempotent when applied multiple times', () => {
      const once = applyManifestPatch(createBaseManifest());
      const twice = applyManifestPatch(once);
      const app = twice.manifest.application[0];

      expect(
        app['meta-data'].filter((m) => m.$['android:name'] === 'com.google.android.gms.car.application')
      ).toHaveLength(1);
      expect(
        app.service.filter((s) => s.$['android:name'] === 'radio.webe.app.auto.WeBeAutoMediaService')
      ).toHaveLength(1);
      expect(
        app.provider.filter(
          (p) => p.$['android:name'] === 'radio.webe.app.auto.WeBeArtworkContentProvider'
        )
      ).toHaveLength(1);
      expect(app.service).toHaveLength(2);
      const searchFilters = app.activity[0]['intent-filter'].filter((filter) =>
        (filter.action ?? []).some(
          (action) => action.$['android:name'] === 'android.media.action.MEDIA_PLAY_FROM_SEARCH'
        )
      );
      expect(searchFilters).toHaveLength(1);
    });
  });

  describe('applyAppBuildGradlePatch', () => {
    const sampleGradle = `android {
    namespace 'radio.webe.app'
}

dependencies {
    implementation("com.facebook.react:react-android")
}
`;

    it('injects Media3 1.9.1 dependencies once', () => {
      const patched = applyAppBuildGradlePatch(sampleGradle);
      expect(patched).toContain('implementation "androidx.media3:media3-session:1.9.1"');
      expect(patched).toContain('implementation "androidx.media3:media3-exoplayer:1.9.1"');
      expect(patched).toContain('implementation "androidx.media3:media3-datasource:1.9.1"');
      expect(patched).toContain('implementation "androidx.media3:media3-common:1.9.1"');

      const patchedTwice = applyAppBuildGradlePatch(patched);
      expect(patchedTwice).toBe(patched);
    });
  });

  describe('applyProguardRulesPatch', () => {
    it('adds Android Auto ProGuard keep rule once', () => {
      const sample = '# existing rules\n-keep class foo.** { *; }\n';
      const patched = applyProguardRulesPatch(sample);
      expect(patched).toContain('-keep class radio.webe.app.auto.** { *; }');

      const patchedTwice = applyProguardRulesPatch(patched);
      expect(patchedTwice).toBe(patched);
    });
  });

  describe('native XML & Kotlin asset files', () => {
    const assetsRoot = path.resolve(__dirname, '..', 'android-auto');

    it('ships valid automotive_app_desc.xml and all 5 bitmap drawables', () => {
      const carDesc = fs.readFileSync(path.join(assetsRoot, 'xml', 'automotive_app_desc.xml'), 'utf8');
      expect(carDesc).toContain('<automotiveApp>');
      expect(carDesc).toContain('<uses name="media" />');

      for (const file of [
        'ic_auto_radio.png',
        'ic_auto_recent.png',
        'ic_auto_podcasts.png',
        'ic_auto_schools.png',
        'ic_auto_notification.png',
      ]) {
        const png = fs.readFileSync(path.join(assetsRoot, 'drawable', file));
        expect(png.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
        expect(png.length).toBeGreaterThan(500);
      }
    });

    it('ships all 5 native Kotlin source files', () => {
      const kotlinDir = path.join(assetsRoot, 'java', 'radio', 'webe', 'app', 'auto');
      for (const file of [
        'WeBeAutoModels.kt',
        'WeBeArtworkContentProvider.kt',
        'WeBeAutoCatalog.kt',
        'WeBeLiveMetadataPlayer.kt',
        'WeBeAutoMediaService.kt',
      ]) {
        expect(fs.existsSync(path.join(kotlinDir, file))).toBe(true);
      }

      const serviceSource = fs.readFileSync(path.join(kotlinDir, 'WeBeAutoMediaService.kt'), 'utf8');
      expect(serviceSource).toContain('"Icy-MetaData" to "1"');
      expect(serviceSource).toContain('override fun onMetadata');
      expect(serviceSource).toContain('is IcyInfo');
      expect(serviceSource).toContain('catalog.prewarm()');
      expect(serviceSource).toContain('enrichLiveCoverInBackground');
      expect(serviceSource).toContain('override fun onSubscribe');
      expect(serviceSource).toContain('notifyChildrenChanged');
      expect(serviceSource).not.toContain('DataSourceBitmapLoader(');

      const catalogSource = fs.readFileSync(path.join(kotlinDir, 'WeBeAutoCatalog.kt'), 'utf8');
      expect(catalogSource).toContain('fun enrichLiveTrackInfo');
      expect(catalogSource).toContain('httpGetNetwork');
      expect(catalogSource).toContain('readHttpCache');
      expect(catalogSource).toContain('filters%5Bepisodes%5D%5Baudio%5D%5Bid%5D%5B%24notNull%5D=true');
      expect(catalogSource).toContain('filters%5Baudio%5D%5Bid%5D%5B%24notNull%5D=true');
      expect(catalogSource).toContain('isValidBrowsableId');
      expect(catalogSource).toContain('MEDIA_ID_SUGGESTED_ROOT');
      expect(catalogSource).not.toContain('.setFolderType(');

      const artworkSource = fs.readFileSync(path.join(kotlinDir, 'WeBeArtworkContentProvider.kt'), 'utf8');
      expect(artworkSource).toContain('mode != "r" && mode != "rt"');
    });
  });
});
