package me.nverk.callaudio

import android.content.Context
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Build
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.types.Enumerable

enum class CallAudioMode(val value: String) : Enumerable {
  OFF("off"),
  LISTEN("listen"),
  TALK("talk"),
}

class CallAudioModule : Module() {
  private val audioManager: AudioManager
    get() {
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      return context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    }

  override fun definition() = ModuleDefinition {
    Name("CallAudio")

    AsyncFunction("setMode") { mode: CallAudioMode ->
      val manager = audioManager
      if (mode == CallAudioMode.OFF) {
        manager.mode = AudioManager.MODE_NORMAL
        useSpeaker(manager, false)
      } else {
        // WebRTC plays on the call stream, which phones send to the earpiece.
        manager.mode = AudioManager.MODE_IN_COMMUNICATION
        useSpeaker(manager, !hasHeadset(manager))
      }
    }
  }

  private fun useSpeaker(manager: AudioManager, on: Boolean) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
      @Suppress("DEPRECATION")
      manager.isSpeakerphoneOn = on
      return
    }
    val speaker = manager.availableCommunicationDevices.find {
      it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER
    }
    if (on && speaker != null) manager.setCommunicationDevice(speaker)
    else manager.clearCommunicationDevice()
  }

  private fun hasHeadset(manager: AudioManager): Boolean =
    manager.getDevices(AudioManager.GET_DEVICES_OUTPUTS).any { it.type in HEADSETS }

  private companion object {
    val HEADSETS = setOf(
      AudioDeviceInfo.TYPE_WIRED_HEADSET,
      AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
      AudioDeviceInfo.TYPE_USB_HEADSET,
      AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
    )
  }
}
