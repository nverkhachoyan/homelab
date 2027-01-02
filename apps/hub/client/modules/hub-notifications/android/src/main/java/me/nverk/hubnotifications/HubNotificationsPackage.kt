package me.nverk.hubnotifications

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.os.Bundle
import androidx.core.app.NotificationManagerCompat
import expo.modules.core.interfaces.Package
import expo.modules.core.interfaces.ReactActivityLifecycleListener

/** Found by Expo autolinking, so that no file in the generated `android/` has to be edited. */
class HubNotificationsPackage : Package {
  override fun createReactActivityLifecycleListeners(
    activityContext: Context,
  ): List<ReactActivityLifecycleListener> =
    listOf(HubNotificationActivityListener(activityContext.applicationContext))
}

/** Reads the touches on our notifications from the intents of the launcher activity. */
private class HubNotificationActivityListener(
  private val context: Context,
) : ReactActivityLifecycleListener {
  override fun onCreate(activity: Activity, savedInstanceState: Bundle?) {
    val intent = activity.intent ?: return
    // A restored activity, or one opened from Recents, carries a touch that was answered before.
    val replayed = savedInstanceState != null ||
      intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0
    take(intent, replayed)
  }

  override fun onNewIntent(intent: Intent?): Boolean {
    if (intent != null) take(intent, replayed = false)
    return false
  }

  private fun take(intent: Intent, replayed: Boolean) {
    val payload = intent.getStringExtra(HubNotificationContract.EXTRA_DATA) ?: return
    val action = intent.getStringExtra(HubNotificationContract.EXTRA_ACTION).orEmpty()
    val proof = intent.getStringExtra(HubNotificationContract.EXTRA_PROOF)
    val id = intent.getIntExtra(HubNotificationContract.EXTRA_ID, 0)
    intent.removeExtra(HubNotificationContract.EXTRA_DATA)
    intent.removeExtra(HubNotificationContract.EXTRA_ACTION)
    intent.removeExtra(HubNotificationContract.EXTRA_PROOF)
    intent.removeExtra(HubNotificationContract.EXTRA_ID)

    if (replayed || proof != HubNotificationStore.launchProof(context)) return
    if (action !in HubNotificationContract.FOREGROUND_ACTIONS) return
    val data = stringsOf(payload) ?: return
    // A button does not take its notification away the way a touch on it does.
    NotificationManagerCompat.from(context).cancel(id)
    HubNotificationIntentBuffer.offer(HubNotificationResponse(action, data))
  }
}
