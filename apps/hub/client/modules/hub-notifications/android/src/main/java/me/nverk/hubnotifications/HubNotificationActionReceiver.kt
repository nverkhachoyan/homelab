package me.nverk.hubnotifications

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log
import androidx.core.app.NotificationManagerCompat
import java.util.concurrent.Executors
import org.json.JSONObject

/**
 * The buttons that leave the app closed: snooze and dismiss, and nothing else. The hub takes the
 * device's credential for no other request, and unlocking must never happen from here.
 */
class HubNotificationActionReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val data = stringsOf(intent.getStringExtra(HubNotificationContract.EXTRA_DATA)) ?: return
    val (path, body) = when (intent.getStringExtra(HubNotificationContract.EXTRA_ACTION)) {
      HubNotificationContract.ACTION_SNOOZE -> snoozeRequest(data) ?: return
      HubNotificationContract.ACTION_DISMISS -> dismissRequest(data) ?: return
      else -> return
    }
    val id = intent.getIntExtra(HubNotificationContract.EXTRA_ID, 0)
    val appContext = context.applicationContext

    val pending = goAsync()
    executor.execute {
      try {
        if (post(appContext, path, body)) NotificationManagerCompat.from(appContext).cancel(id)
      } catch (err: Exception) {
        Log.w(TAG, "could not act on a notification: ${err.javaClass.simpleName}")
      } finally {
        pending.finish()
      }
    }
  }

  private fun snoozeRequest(data: Map<String, String>): Pair<String, JSONObject>? {
    val alertId = data["snoozeAlertId"]?.ifEmpty { null } ?: return null
    val body = JSONObject().put("alertId", alertId).put("durationMinutes", SNOOZE_MINUTES)
    // The hub snoozes the people alert one camera at a time.
    val camera = data["camera"]
    if (alertId == PEOPLE_ALERT && !camera.isNullOrEmpty()) body.put("scope", camera)
    return "/api/alerts/snooze" to body
  }

  private fun dismissRequest(data: Map<String, String>): Pair<String, JSONObject>? {
    val alertId = data["alertId"]?.ifEmpty { null } ?: return null
    return "/api/alerts/dismiss" to JSONObject().put("id", alertId)
  }

  /** Whether the hub accepted it. Bounded, as Android gives a broadcast about ten seconds. */
  private fun post(context: Context, path: String, body: JSONObject): Boolean {
    val credential = HubNotificationStore.read(context) ?: return false
    val connection = credential.open(path, TIMEOUT_MS, TIMEOUT_MS)
    return try {
      connection.requestMethod = "POST"
      connection.doOutput = true
      connection.setRequestProperty("Content-Type", "application/json")
      connection.outputStream.use { it.write(body.toString().toByteArray()) }
      val status = connection.responseCode
      val accepted = status in 200..299
      if (!accepted) Log.w(TAG, "the hub answered $status for $path")
      accepted
    } finally {
      connection.disconnect()
    }
  }

  private companion object {
    const val TAG = "HubNotifications"
    const val PEOPLE_ALERT = "frigate/people"
    const val SNOOZE_MINUTES = 15
    const val TIMEOUT_MS = 4_000

    val executor = Executors.newFixedThreadPool(2)
  }
}
