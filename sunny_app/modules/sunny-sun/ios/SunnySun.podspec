Pod::Spec.new do |s|
  s.name           = 'SunnySun'
  s.version        = '1.0.0'
  s.summary        = 'The eclipse behind the Sunny setup screens'
  s.description    = 'Draws the animated eclipse with Metal and keeps its horizon above the keyboard.'
  s.license        = 'UNLICENSED'
  s.author         = 'Sunny'
  s.homepage       = 'https://docs.expo.dev/modules/'
  s.platforms      = { :ios => '17.2' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true
  s.frameworks     = 'Metal', 'MetalKit', 'QuartzCore'
  s.dependency 'ExpoModulesCore'
  s.source_files   = '*.swift'
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES'
  }
end
