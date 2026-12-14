Pod::Spec.new do |s|
  s.name           = 'WeBeAudioBridge'
  s.version        = '1.0.0'
  s.summary        = 'Native live timed metadata sync and Apple CarPlay Audio App integration for WeBe Radio'
  s.description    = 'Extracts synchronized ICY/ID3 metadata from AVPlayer and provides native CarPlay scenes and playback coordination.'
  s.license        = 'MIT'
  s.author         = 'WeBe Radio'
  s.homepage       = 'https://webe.radio'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { :git => 'https://github.com/mlongano/WeberadioPlayer.git' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.frameworks = 'AVFoundation', 'MediaPlayer', 'UIKit'
  s.weak_frameworks = 'CarPlay'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }

  s.source_files = "**/*.{h,m,swift}"
end
