package me.nverk.hubnotifications

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.Build
import android.os.SystemClock
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import com.google.firebase.messaging.RemoteMessage
import expo.modules.notifications.service.ExpoFirebaseMessagingService
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.util.concurrent.atomic.AtomicInteger
import org.json.JSONObject

/**
 * Draws the hub's data-only pushes, in every state of the app, with a camera picture and buttons.
 * Every other push goes to `expo-notifications` as before.
 */
class HubFirebaseMessagingService : ExpoFirebaseMessagingService() {
  override fun onMessageReceived(remoteMessage: RemoteMessage) {
    // Expo's push service sends the hub's `data` as JSON text under `body`.
    val data = stringsOf(remoteMessage.data["body"]) ?: remoteMessage.data
    if (data["hubRich"] != "1") {
      super.onMessageReceived(remoteMessage)
      return
    }
    try {
      show(data)
    } catch (err: RuntimeException) {
      Log.w(TAG, "could not show a notification: ${err.javaClass.simpleName}")
    }
  }

  private fun show(data: Map<String, String>) {
    val manager = NotificationManagerCompat.from(this)
    if (!manager.areNotificationsEnabled()) return
    val channelId = data["channelId"]?.ifEmpty { null } ?: DEFAULT_CHANNEL
    ensureChannel(DEFAULT_CHANNEL)
    ensureChannel(channelId)

    // Seeded by the clock, so that a restarted process does not replace what is still shown.
    val id = nextId.incrementAndGet() and ID_MASK
    val payload = JSONObject(data).toString()
    val urgent = data["urgent"] == "1"
    val builder = NotificationCompat.Builder(this, channelId)
      .setSmallIcon(smallIcon())
      .setContentTitle(data["title"])
      .setContentText(data["body"])
      .setAutoCancel(true)
      .setPriority(
        if (urgent) NotificationCompat.PRIORITY_HIGH else NotificationCompat.PRIORITY_DEFAULT,
      )
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
      builder.setDefaults(NotificationCompat.DEFAULT_ALL)
    }
    launchIntent(HubNotificationContract.ACTION_DEFAULT, payload, id, 0)
      ?.let(builder::setContentIntent)
    addButtons(builder, data, payload, id)

    val picture = data["previewPath"]?.let(::fetchPicture)
    if (picture == null) {
      builder.setStyle(NotificationCompat.BigTextStyle().bigText(data["body"]))
    } else {
      // A thumbnail while collapsed, the whole picture once opened.
      builder
        .setLargeIcon(picture)
        .setStyle(
          NotificationCompat.BigPictureStyle().bigPicture(picture).bigLargeIcon(null as Bitmap?),
        )
    }

    try {
      manager.notify(id, builder.build())
    } catch (err: SecurityException) {
      Log.w(TAG, "not allowed to show notifications")
    }
  }

  private fun addButtons(
    builder: NotificationCompat.Builder,
    data: Map<String, String>,
    payload: String,
    id: Int,
  ) {
    var slot = 1
    fun add(title: String, intent: PendingIntent?, needsUnlock: Boolean = false) {
      if (intent == null) return
      builder.addAction(
        NotificationCompat.Action.Builder(0, title, intent)
          .setAuthenticationRequired(needsUnlock)
          .build(),
      )
    }
    fun opensApp(title: String, action: String, needsUnlock: Boolean = false) =
      add(title, launchIntent(action, payload, id, slot++), needsUnlock)
    // A button that has nothing to send would only look broken.
    fun staysClosed(title: String, action: String, needed: String) {
      if (data[needed].isNullOrEmpty()) return
      add(title, receiverIntent(action, payload, id, slot++))
    }
    fun watchLive() = opensApp("Watch Live", HubNotificationContract.ACTION_WATCH_LIVE)
    fun snooze() =
      staysClosed("Snooze 15m", HubNotificationContract.ACTION_SNOOZE, "snoozeAlertId")

    when (data["categoryId"]) {
      "frigate-doorbell" -> {
        watchLive()
        snooze()
      }
      "frigate-doorbell-gate" -> {
        watchLive()
        snooze()
        // Opens the app, which asks again. Never sent to the receiver.
        opensApp("Unlock Gate", HubNotificationContract.ACTION_UNLOCK_GATE, needsUnlock = true)
      }
      "frigate-person" -> {
        opensApp("View Event", HubNotificationContract.ACTION_VIEW_EVENT)
        snooze()
      }
      "hub-alert" ->
        staysClosed("Dismiss", HubNotificationContract.ACTION_DISMISS, "alertId")
    }
  }

  /** PendingIntents that differ only in their extras need request codes of their own. */
  private fun requestCode(id: Int, slot: Int) = id * SLOTS + slot

  private fun launchIntent(action: String, payload: String, id: Int, slot: Int): PendingIntent? {
    val intent = packageManager.getLaunchIntentForPackage(packageName) ?: return null
    intent
      .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
      .putExtra(HubNotificationContract.EXTRA_ACTION, action)
      .putExtra(HubNotificationContract.EXTRA_DATA, payload)
      .putExtra(HubNotificationContract.EXTRA_ID, id)
      .putExtra(HubNotificationContract.EXTRA_PROOF, HubNotificationStore.launchProof(this))
    return PendingIntent.getActivity(this, requestCode(id, slot), intent, PENDING_FLAGS)
  }

  private fun receiverIntent(action: String, payload: String, id: Int, slot: Int): PendingIntent {
    val intent = Intent(this, HubNotificationActionReceiver::class.java)
      .putExtra(HubNotificationContract.EXTRA_ACTION, action)
      .putExtra(HubNotificationContract.EXTRA_DATA, payload)
      .putExtra(HubNotificationContract.EXTRA_ID, id)
    return PendingIntent.getBroadcast(this, requestCode(id, slot), intent, PENDING_FLAGS)
  }

  /** A push can be the first thing to run after an install or a restore. */
  private fun ensureChannel(channelId: String) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (manager.getNotificationChannel(channelId) != null) return
    manager.createNotificationChannel(
      NotificationChannel(channelId, "Alerts", NotificationManager.IMPORTANCE_HIGH),
    )
  }

  /** The icon `expo-notifications` was configured with, else the app's own. */
  private fun smallIcon(): Int {
    val metaData = packageManager
      .getApplicationInfo(packageName, PackageManager.GET_META_DATA)
      .metaData
    val configured = metaData?.getInt(ICON_META_DATA, 0) ?: 0
    return when {
      configured != 0 -> configured
      applicationInfo.icon != 0 -> applicationInfo.icon
      else -> android.R.drawable.ic_dialog_info
    }
  }

  /** Null for whatever goes wrong: the notification is shown without a picture then. */
  private fun fetchPicture(path: String): Bitmap? {
    if (!isPreviewPath(path)) return null
    val credential = HubNotificationStore.read(this) ?: return null
    var connection: HttpURLConnection? = null
    return try {
      val deadline = SystemClock.elapsedRealtime() + PICTURE_DEADLINE_MS
      connection = credential.open(path, CONNECT_TIMEOUT_MS, READ_TIMEOUT_MS)
      val status = connection.responseCode
      if (status != HttpURLConnection.HTTP_OK) {
        Log.w(TAG, "the hub answered $status for a picture")
        null
      } else {
        readImage(connection, deadline)?.let(::decodeJpeg)
      }
    } catch (err: Exception) {
      Log.w(TAG, "could not fetch a picture: ${err.javaClass.simpleName}")
      null
    } catch (err: OutOfMemoryError) {
      Log.w(TAG, "not enough memory for a picture")
      null
    } finally {
      connection?.disconnect()
    }
  }

  private fun isPreviewPath(path: String): Boolean =
    path.startsWith(PREVIEW_PREFIX) &&
      !path.contains("..") &&
      !path.substringBefore('?').contains("%2e", ignoreCase = true) &&
      path.none { it.isWhitespace() || it.isISOControl() || it == '\\' || it == '#' }

  /** Null if it is too large or too slow. The read timeout alone does not bound a trickle. */
  private fun readImage(connection: HttpURLConnection, deadline: Long): ByteArray? =
    connection.inputStream.use { input ->
      val output = ByteArrayOutputStream()
      val buffer = ByteArray(16 * 1024)
      while (true) {
        val read = input.read(buffer)
        if (read < 0) break
        if (output.size() + read > MAX_IMAGE_BYTES) return null
        if (SystemClock.elapsedRealtime() > deadline) return null
        output.write(buffer, 0, read)
      }
      output.toByteArray()
    }

  private fun decodeJpeg(bytes: ByteArray): Bitmap? {
    if (bytes.size < 2 || bytes[0] != 0xFF.toByte() || bytes[1] != 0xD8.toByte()) return null
    val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
    val longest = maxOf(options.outWidth, options.outHeight)
    if (longest <= 0) return null
    var sample = 1
    while (longest / sample > MAX_IMAGE_DIMENSION) sample *= 2
    options.inJustDecodeBounds = false
    options.inSampleSize = sample
    // A camera frame has no transparency, and this halves what the system has to hold.
    options.inPreferredConfig = Bitmap.Config.RGB_565
    return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
  }

  private companion object {
    const val TAG = "HubNotifications"
    const val DEFAULT_CHANNEL = "default"
    const val PREVIEW_PREFIX = "/api/push-preview/"
    const val ICON_META_DATA = "expo.modules.notifications.default_notification_icon"
    const val MAX_IMAGE_BYTES = 1_500_000
    const val MAX_IMAGE_DIMENSION = 1024
    const val CONNECT_TIMEOUT_MS = 5_000
    const val READ_TIMEOUT_MS = 6_000
    // FCM gives a message about twenty seconds.
    const val PICTURE_DEADLINE_MS = 12_000L
    const val PENDING_FLAGS = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    const val SLOTS = 8
    const val ID_MASK = 0x0FFFFFFF

    val nextId = AtomicInteger((System.currentTimeMillis() / 1000).toInt())
  }
}
