package me.nverk.hubnotifications

import android.content.Context
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

private const val ACTION_EVENT = "onNotificationAction"

class HubNotificationsModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("HubNotifications")

    Events(ACTION_EVENT)

    AsyncFunction("setNotificationConfig") { hubUrl: String, credential: String ->
      HubNotificationStore.save(context, hubUrl, credential)
    }

    AsyncFunction("clearNotificationConfig") { ->
      HubNotificationStore.clear(context)
    }

    AsyncFunction("consumePendingAction") { ->
      HubNotificationIntentBuffer.consume()?.toMap()
    }

    OnStartObserving(ACTION_EVENT) {
      HubNotificationIntentBuffer.listen { sendEvent(ACTION_EVENT, it.toMap()) }
    }

    OnStopObserving(ACTION_EVENT) {
      HubNotificationIntentBuffer.listen(null)
    }

    OnDestroy {
      HubNotificationIntentBuffer.listen(null)
    }
  }
}
