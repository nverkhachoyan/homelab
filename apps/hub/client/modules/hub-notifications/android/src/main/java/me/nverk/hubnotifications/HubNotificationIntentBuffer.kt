package me.nverk.hubnotifications

/** A touch on a notification, or on one of its buttons that open the app. */
internal data class HubNotificationResponse(
  val actionIdentifier: String,
  val data: Map<String, String>,
) {
  fun toMap(): Map<String, Any> = mapOf("actionIdentifier" to actionIdentifier, "data" to data)
}

/** Holds a touch until JavaScript listens for it, as the one that starts the app comes first. */
internal object HubNotificationIntentBuffer {
  private var pending: HubNotificationResponse? = null
  private var listener: ((HubNotificationResponse) -> Unit)? = null

  /** Goes to the listener or waits, never both. */
  @Synchronized
  fun offer(response: HubNotificationResponse) {
    val current = listener
    if (current == null) pending = response else current(response)
  }

  @Synchronized
  fun consume(): HubNotificationResponse? = pending.also { pending = null }

  @Synchronized
  fun listen(next: ((HubNotificationResponse) -> Unit)?) {
    listener = next
  }
}
