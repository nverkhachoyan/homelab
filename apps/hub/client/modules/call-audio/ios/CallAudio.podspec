Pod::Spec.new do |s|
  s.name           = 'CallAudio'
  s.version        = '1.0.0'
  s.summary        = 'Audio routing for live video and two-way talk'
  s.author         = 'Homelab Hub'
  s.homepage       = 'https://github.com/nverkhachoyan/homelab-cluster'
  s.license        = 'MIT'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.dependency 'JitsiWebRTC'

  s.source_files = '**/*.{h,m,swift}'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end
