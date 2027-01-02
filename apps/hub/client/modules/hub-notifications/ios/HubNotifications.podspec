Pod::Spec.new do |s|
  s.name           = 'HubNotifications'
  s.version        = '1.0.0'
  s.summary        = 'Notification buttons that work while the app is closed'
  s.author         = 'Homelab Hub'
  s.homepage       = 'https://github.com/nverkhachoyan/homelab'
  s.license        = 'MIT'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.source_files = '**/*.{h,m,swift}'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end
