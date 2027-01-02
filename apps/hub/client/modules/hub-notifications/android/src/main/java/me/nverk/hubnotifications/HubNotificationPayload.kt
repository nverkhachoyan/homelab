package me.nverk.hubnotifications

import org.json.JSONException
import org.json.JSONObject

/** The names that the notifications' intents and `client/lib/push.ts` share. */
internal object HubNotificationContract {
  const val EXTRA_ACTION = "hub_notification_action"
  const val EXTRA_DATA = "hub_notification_data"
  const val EXTRA_ID = "hub_notification_id"
  const val EXTRA_PROOF = "hub_notification_proof"

  const val ACTION_DEFAULT = ""
  const val ACTION_WATCH_LIVE = "watch_live"
  const val ACTION_VIEW_EVENT = "view_event"
  const val ACTION_SNOOZE = "snooze_15m"
  const val ACTION_UNLOCK_GATE = "unlock_gate"
  const val ACTION_DISMISS = "dismiss"

  /** All that may arrive through the launcher activity. The rest goes to the receiver only. */
  val FOREGROUND_ACTIONS =
    setOf(ACTION_DEFAULT, ACTION_WATCH_LIVE, ACTION_VIEW_EVENT, ACTION_UNLOCK_GATE)
}

/** The strings of a JSON object, or null if `json` is not one. */
internal fun stringsOf(json: String?): Map<String, String>? {
  if (json == null) return null
  val parsed = try {
    JSONObject(json)
  } catch (err: JSONException) {
    return null
  }
  return buildMap {
    for (key in parsed.keys()) {
      val value = parsed.opt(key)
      if (value is String) put(key, value)
    }
  }
}
