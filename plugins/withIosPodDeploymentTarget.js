const { createRunOncePlugin, withPodfile } = require('expo/config-plugins');

const MARKER = '# [withIosPodDeploymentTarget] Clamp pod targets for Xcode 27+';

/**
 * Injects a CocoaPods post_install clamp raising IPHONEOS_DEPLOYMENT_TARGET
 * on all Pod targets (including resource bundle targets) to at least 15.1
 * so Xcode 27+ builds succeed cleanly.
 */
function applyPodfilePatch(contents) {
  if (contents.includes(MARKER)) {
    return contents;
  }

  const pattern = /([ \t]*react_native_post_install\([\s\S]*?\n[ \t]*\))/;
  const match = contents.match(pattern);
  if (!match) {
    throw new Error(
      'withIosPodDeploymentTarget: Could not locate react_native_post_install(...) inside ios/Podfile'
    );
  }

  const snippet = [
    '',
    `    ${MARKER}`,
    "    min_ios = (podfile_properties['ios.deploymentTarget'] || '15.1').to_f",
    '    projects = [installer.pods_project] + (installer.respond_to?(:generated_projects) ? installer.generated_projects : [])',
    '    projects.uniq.each do |project|',
    '      project.targets.each do |target|',
    '        target.build_configurations.each do |build_config|',
    "          current = build_config.build_settings['IPHONEOS_DEPLOYMENT_TARGET']",
    '          if current.nil? || current.to_s.empty? || current.to_f < min_ios',
    "            build_config.build_settings['IPHONEOS_DEPLOYMENT_TARGET'] = min_ios.to_s",
    '          end',
    '        end',
    '      end',
    '    end',
  ].join('\n');

  return contents.replace(pattern, `$1\n${snippet}`);
}

const withIosPodDeploymentTarget = (config) => {
  return withPodfile(config, (podfileConfig) => {
    podfileConfig.modResults.contents = applyPodfilePatch(podfileConfig.modResults.contents);
    return podfileConfig;
  });
};

const plugin = createRunOncePlugin(withIosPodDeploymentTarget, 'withIosPodDeploymentTarget', '1.0.0');
plugin.applyPodfilePatch = applyPodfilePatch;
module.exports = plugin;
