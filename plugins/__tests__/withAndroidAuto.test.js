const fs = require('fs');
const path = require('path');
const { applyManifestPatch, applyAppBuildGradlePatch } = require('../withAndroidAuto');

describe('withAndroidAuto config plugin', () => {
  describe('applyManifestPatch', () => {
    const createBaseManifest = () => ({
      manifest: {
        application: [
          {
            $: { 'android:name': '.MainApplication' },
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

  describe('native XML & Kotlin asset files', () => {
    const assetsRoot = path.resolve(__dirname, '..', 'android-auto');

    it('ships valid automotive_app_desc.xml and all 5 vector drawables', () => {
      const carDesc = fs.readFileSync(path.join(assetsRoot, 'xml', 'automotive_app_desc.xml'), 'utf8');
      expect(carDesc).toContain('<automotiveApp>');
      expect(carDesc).toContain('<uses name="media" />');

      for (const file of [
        'ic_auto_radio.xml',
        'ic_auto_recent.xml',
        'ic_auto_podcasts.xml',
        'ic_auto_schools.xml',
        'ic_auto_notification.xml',
      ]) {
        const xml = fs.readFileSync(path.join(assetsRoot, 'drawable', file), 'utf8');
        expect(xml).toContain('<vector');
        expect(xml).toContain('android:fillColor="#FFFFFF"');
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
    });
  });
});
