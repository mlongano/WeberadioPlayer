const fs = require('fs');
const path = require('path');
const {
  AndroidConfig,
  createRunOncePlugin,
  withAndroidManifest,
  withAppBuildGradle,
  withDangerousMod,
  withMainActivity,
  withStringsXml,
} = require('expo/config-plugins');

const GRADLE_MARKER = '// [withAndroidAuto] Jetpack Media3 dependencies';
const PROGUARD_MARKER = '# [withAndroidAuto] Keep Android Auto Media3 service and artwork provider';
const MAIN_ACTIVITY_MARKER = '// [withAndroidAuto] Handle MEDIA_PLAY_FROM_SEARCH';
const MEDIA3_VERSION = '1.9.1';

const AUTO_SERVICE_NAME = 'radio.webe.app.auto.WeBeAutoMediaService';
const ARTWORK_PROVIDER_NAME = 'radio.webe.app.auto.WeBeArtworkContentProvider';
const CAR_APP_META_NAME = 'com.google.android.gms.car.application';
const CAR_SMALL_ICON_META_NAME = 'com.google.android.gms.car.notification.SmallIcon';
const MEDIA_PLAY_FROM_SEARCH_ACTION = 'android.media.action.MEDIA_PLAY_FROM_SEARCH';

function upsertByAndroidName(list, androidName, entry) {
  const nextList = Array.isArray(list) ? list : [];
  const existingIdx = nextList.findIndex((item) => item?.$?.['android:name'] === androidName);
  if (existingIdx >= 0) {
    nextList[existingIdx] = entry;
  } else {
    nextList.push(entry);
  }
  return nextList;
}

/**
 * Inject Android Auto metadata, exported Media3 MediaLibraryService, and
 * read-only artwork ContentProvider into AndroidManifest.xml without disturbing
 * existing foreground services such as expo-audio's AudioControlsService.
 */
function applyManifestPatch(androidManifest) {
  const application = AndroidConfig.Manifest.getMainApplicationOrThrow(androidManifest);

  application['meta-data'] = upsertByAndroidName(application['meta-data'], CAR_APP_META_NAME, {
    $: {
      'android:name': CAR_APP_META_NAME,
      'android:resource': '@xml/automotive_app_desc',
    },
  });

  application['meta-data'] = upsertByAndroidName(
    application['meta-data'],
    CAR_SMALL_ICON_META_NAME,
    {
      $: {
        'android:name': CAR_SMALL_ICON_META_NAME,
        'android:resource': '@drawable/ic_auto_notification',
      },
    }
  );

  application.service = upsertByAndroidName(application.service, AUTO_SERVICE_NAME, {
    $: {
      'android:name': AUTO_SERVICE_NAME,
      'android:exported': 'true',
      'android:foregroundServiceType': 'mediaPlayback',
    },
    'intent-filter': [
      {
        action: [
          { $: { 'android:name': 'androidx.media3.session.MediaLibraryService' } },
          { $: { 'android:name': 'android.media.browse.MediaBrowserService' } },
        ],
      },
    ],
  });

  application.provider = upsertByAndroidName(application.provider, ARTWORK_PROVIDER_NAME, {
    $: {
      'android:name': ARTWORK_PROVIDER_NAME,
      'android:authorities': '${applicationId}.auto.artwork',
      'android:exported': 'true',
      'android:grantUriPermissions': 'true',
    },
  });

  const activities = Array.isArray(application.activity) ? application.activity : [];
  const mainActivity =
    activities.find((activity) => activity?.$?.['android:name'] === '.MainActivity') ??
    activities[0];
  if (mainActivity) {
    const filters = Array.isArray(mainActivity['intent-filter'])
      ? mainActivity['intent-filter']
      : [];
    const hasSearchFilter = filters.some((filter) =>
      (filter.action ?? []).some((action) => action?.$?.['android:name'] === MEDIA_PLAY_FROM_SEARCH_ACTION)
    );
    if (!hasSearchFilter) {
      filters.push({
        action: [{ $: { 'android:name': MEDIA_PLAY_FROM_SEARCH_ACTION } }],
        category: [{ $: { 'android:name': 'android.intent.category.DEFAULT' } }],
      });
      mainActivity['intent-filter'] = filters;
    }
  }

  return androidManifest;
}

/**
 * Add Jetpack Media3 1.9.1 dependencies (matching expo-audio@58.0.12) to
 * android/app/build.gradle if not already injected.
 */
function applyAppBuildGradlePatch(contents) {
  if (contents.includes(GRADLE_MARKER)) {
    return contents;
  }

  const pattern = /(dependencies\s*\{)/;
  if (!pattern.test(contents)) {
    throw new Error('withAndroidAuto: Could not locate dependencies { block in app/build.gradle');
  }

  const block = [
    '$1',
    `    ${GRADLE_MARKER}`,
    `    implementation "androidx.media3:media3-session:${MEDIA3_VERSION}"`,
    `    implementation "androidx.media3:media3-exoplayer:${MEDIA3_VERSION}"`,
    `    implementation "androidx.media3:media3-datasource:${MEDIA3_VERSION}"`,
    `    implementation "androidx.media3:media3-common:${MEDIA3_VERSION}"`,
  ].join('\n');

  return contents.replace(pattern, block);
}

/**
 * Keep Android Auto Media3 service, ContentProvider, and model classes from
 * R8/ProGuard shrinking or obfuscation in release builds.
 */
function applyProguardRulesPatch(contents) {
  const base = typeof contents === 'string' ? contents : '';
  if (base.includes(PROGUARD_MARKER)) {
    return base;
  }

  const rule = [
    PROGUARD_MARKER,
    '-keep class radio.webe.app.auto.** { *; }',
    '-keep class radio.webe.app.bridge.WeBeAutoPlaybackCoordinator { *; }',
  ].join('\n');

  if (!base.trim()) {
    return `${rule}\n`;
  }
  const trimmedEnd = base.replace(/\s*$/, '');
  return `${trimmedEnd}\n\n${rule}\n`;
}

/**
 * Route MEDIA_PLAY_FROM_SEARCH intents delivered to MainActivity (both cold
 * launch via onCreate and warm launch via onNewIntent) to WeBeAutoSearchHandler.
 */
function applyMainActivityPatch(contents) {
  if (contents.includes(MAIN_ACTIVITY_MARKER)) {
    return contents;
  }

  const onCreatePattern = /super\.onCreate\([^)]*\)/;
  if (!onCreatePattern.test(contents)) {
    throw new Error('withAndroidAuto: Could not locate super.onCreate(...) in MainActivity.kt');
  }

  let patched = contents.replace(
    onCreatePattern,
    [
      '$&',
      `    ${MAIN_ACTIVITY_MARKER}`,
      '    radio.webe.app.auto.WeBeAutoSearchHandler.handleIntent(this, intent)',
    ].join('\n')
  );

  if (patched.includes('override fun onNewIntent(')) {
    const onNewIntentPattern = /super\.onNewIntent\([^)]*\)/;
    if (!onNewIntentPattern.test(patched)) {
      throw new Error('withAndroidAuto: Could not locate super.onNewIntent(...) in MainActivity.kt');
    }
    patched = patched.replace(
      onNewIntentPattern,
      [
        '$&',
        '    radio.webe.app.auto.WeBeAutoSearchHandler.handleIntent(this, intent)',
      ].join('\n')
    );
  } else {
    const lastBraceIndex = patched.lastIndexOf('}');
    if (lastBraceIndex < 0) {
      throw new Error('withAndroidAuto: Could not locate closing brace in MainActivity.kt');
    }
    const methodBlock = [
      '',
      '  override fun onNewIntent(intent: android.content.Intent) {',
      '    super.onNewIntent(intent)',
      '    radio.webe.app.auto.WeBeAutoSearchHandler.handleIntent(this, intent)',
      '  }',
      '',
    ].join('\n');
    patched = `${patched.slice(0, lastBraceIndex)}${methodBlock}${patched.slice(lastBraceIndex)}`;
  }

  return patched;
}

function copyDirectoryFiles(srcDir, destDir, filterFn) {
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    if (filterFn && !filterFn(entry.name)) continue;
    fs.copyFileSync(path.join(srcDir, entry.name), path.join(destDir, entry.name));
  }
}

function copyAndroidAutoNativeFiles(projectRoot, androidRoot) {
  const pluginAssetsRoot = path.join(projectRoot, 'plugins', 'android-auto');
  const mainRoot = path.join(androidRoot, 'app', 'src', 'main');

  const xmlDest = path.join(mainRoot, 'res', 'xml');
  fs.mkdirSync(xmlDest, { recursive: true });
  fs.copyFileSync(
    path.join(pluginAssetsRoot, 'xml', 'automotive_app_desc.xml'),
    path.join(xmlDest, 'automotive_app_desc.xml')
  );

  const drawableDest = path.join(mainRoot, 'res', 'drawable');
  copyDirectoryFiles(path.join(pluginAssetsRoot, 'drawable'), drawableDest, (name) =>
    name.endsWith('.png')
  );
  fs.copyFileSync(
    path.join(projectRoot, 'app', 'assets', 'logo.png'),
    path.join(drawableDest, 'webe_auto_artwork.png')
  );

  const javaDest = path.join(mainRoot, 'java', 'radio', 'webe', 'app', 'auto');
  copyDirectoryFiles(path.join(pluginAssetsRoot, 'java', 'radio', 'webe', 'app', 'auto'), javaDest, (name) =>
    name.endsWith('.kt')
  );

  const proguardPath = path.join(androidRoot, 'app', 'proguard-rules.pro');
  const existingProguard = fs.existsSync(proguardPath) ? fs.readFileSync(proguardPath, 'utf8') : '';
  fs.writeFileSync(proguardPath, applyProguardRulesPatch(existingProguard));
}

const withAndroidAuto = (config) => {
  config = AndroidConfig.Permissions.withPermissions(config, [
    'android.permission.FOREGROUND_SERVICE',
    'android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK',
  ]);

  config = withAndroidManifest(config, (manifestConfig) => {
    manifestConfig.modResults = applyManifestPatch(manifestConfig.modResults);
    return manifestConfig;
  });

  config = withStringsXml(config, (stringsConfig) => {
    stringsConfig.modResults = AndroidConfig.Strings.setStringItem(
      [
        { $: { name: 'webe_auto_notification_channel' }, _: 'WeBe Radio Auto' },
        {
          $: { name: 'webe_auto_error_network' },
          _: 'Connessione assente. Verifica la rete e riprova.',
        },
        { $: { name: 'webe_auto_error_not_found' }, _: 'Contenuto non disponibile.' },
        {
          $: { name: 'webe_auto_error_playback' },
          _: 'Impossibile avviare la riproduzione. Riprova.',
        },
      ],
      stringsConfig.modResults
    );
    return stringsConfig;
  });

  config = withMainActivity(config, (mainActivityConfig) => {
    if (mainActivityConfig.modResults.language !== 'kt') {
      throw new Error('withAndroidAuto: Expected Kotlin MainActivity.kt');
    }
    mainActivityConfig.modResults.contents = applyMainActivityPatch(
      mainActivityConfig.modResults.contents
    );
    return mainActivityConfig;
  });

  config = withAppBuildGradle(config, (gradleConfig) => {
    if (gradleConfig.modResults.language !== 'groovy') {
      throw new Error('withAndroidAuto: Expected Groovy app/build.gradle');
    }
    gradleConfig.modResults.contents = applyAppBuildGradlePatch(gradleConfig.modResults.contents);
    return gradleConfig;
  });

  config = withDangerousMod(config, [
    'android',
    async (modConfig) => {
      copyAndroidAutoNativeFiles(
        modConfig.modRequest.projectRoot,
        modConfig.modRequest.platformProjectRoot
      );
      return modConfig;
    },
  ]);

  return config;
};

const plugin = createRunOncePlugin(withAndroidAuto, 'withAndroidAuto', '1.0.0');
plugin.applyManifestPatch = applyManifestPatch;
plugin.applyAppBuildGradlePatch = applyAppBuildGradlePatch;
plugin.applyProguardRulesPatch = applyProguardRulesPatch;
plugin.applyMainActivityPatch = applyMainActivityPatch;
module.exports = plugin;
