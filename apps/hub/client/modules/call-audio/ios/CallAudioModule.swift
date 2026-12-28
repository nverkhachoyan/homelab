import AVFoundation
import ExpoModulesCore
import WebRTC

enum CallAudioMode: String, Enumerable {
  case off
  case listen
  case talk
}

public class CallAudioModule: Module {
  public func definition() -> ModuleDefinition {
    Name("CallAudio")

    OnCreate {
      // Otherwise WebRTC takes over the audio of other apps as soon as a stream has sound.
      let session = RTCAudioSession.sharedInstance()
      session.useManualAudio = true
      session.isAudioEnabled = false
    }

    AsyncFunction("setMode") { (mode: CallAudioMode) in
      try self.apply(mode)
    }

    OnDestroy {
      try? self.apply(.off)
    }
  }

  private func apply(_ mode: CallAudioMode) throws {
    let session = RTCAudioSession.sharedInstance()
    let wasEnabled = session.isAudioEnabled
    session.isAudioEnabled = false

    if mode == .off {
      if wasEnabled {
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
      }
      return
    }

    let configuration = RTCAudioSessionConfiguration.webRTC()
    if mode == .talk {
      // The voice modes cancel the echo of the camera's own sound.
      configuration.category = AVAudioSession.Category.playAndRecord.rawValue
      configuration.mode = AVAudioSession.Mode.videoChat.rawValue
      configuration.categoryOptions = [.defaultToSpeaker, .allowBluetoothHFP]
    } else {
      configuration.category = AVAudioSession.Category.playback.rawValue
      configuration.mode = AVAudioSession.Mode.default.rawValue
      configuration.categoryOptions = []
    }
    RTCAudioSessionConfiguration.setWebRTC(configuration)

    session.lockForConfiguration()
    defer { session.unlockForConfiguration() }
    try session.setConfiguration(configuration, active: true)
    session.isAudioEnabled = true
  }
}
