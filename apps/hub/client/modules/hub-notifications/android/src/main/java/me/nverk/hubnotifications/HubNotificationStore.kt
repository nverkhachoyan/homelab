package me.nverk.hubnotifications

import android.content.Context
import android.content.SharedPreferences
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import android.util.Log
import java.net.HttpURLConnection
import java.net.URL
import java.security.GeneralSecurityException
import java.security.KeyStore
import java.util.UUID
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import org.json.JSONObject

/** What the code that runs without JavaScript knows about the hub. */
internal class HubCredential(val hubUrl: String, val snapshotToken: String) {
  /**
   * A request to `path` on the hub, with the device's credential. Redirects are not followed, as
   * they would take the credential to wherever they point.
   */
  fun open(path: String, connectTimeoutMs: Int, readTimeoutMs: Int): HttpURLConnection {
    val connection = URL(hubUrl.trimEnd('/') + path).openConnection() as HttpURLConnection
    connection.instanceFollowRedirects = false
    connection.useCaches = false
    connection.connectTimeout = connectTimeoutMs
    connection.readTimeout = readTimeoutMs
    connection.setRequestProperty("Authorization", "Bearer $snapshotToken")
    return connection
  }
}

/** Keeps the credential encrypted under a key that never leaves the Android Keystore. */
internal object HubNotificationStore {
  private const val TAG = "HubNotifications"
  private const val KEYSTORE = "AndroidKeyStore"
  private const val KEY_ALIAS = "me.nverk.hub.push_preview_key"
  private const val TRANSFORMATION = "AES/GCM/NoPadding"
  private const val TAG_BITS = 128
  private const val CREDENTIAL_FILE = "me.nverk.hub.push_preview"
  private const val LAUNCH_FILE = "me.nverk.hub.notification_launch"
  private const val IV = "iv"
  private const val CIPHERTEXT = "ciphertext"
  private const val PROOF = "proof"

  /** Replaces the credential. Whatever was kept before is gone even if this throws. */
  @Synchronized
  fun save(context: Context, hubUrl: String, credential: String) {
    clear(context)
    require(isUsableHubUrl(hubUrl)) { "notifications cannot use this hub address" }
    require(credential.isNotEmpty() && credential.none { it.isWhitespace() || it.isISOControl() }) {
      "the notification credential is not usable"
    }
    val plain = JSONObject()
      .put("hubUrl", hubUrl)
      .put("snapshotToken", credential)
      .toString()
      .toByteArray()
    val cipher = Cipher.getInstance(TRANSFORMATION)
    try {
      cipher.init(Cipher.ENCRYPT_MODE, existingKey() ?: newKey())
    } catch (err: GeneralSecurityException) {
      // A key that has gone bad is replaced, as nothing kept under it is worth anything.
      cipher.init(Cipher.ENCRYPT_MODE, newKey())
    }
    val sealed = cipher.doFinal(plain)
    preferences(context, CREDENTIAL_FILE)
      .edit()
      .putString(IV, Base64.encodeToString(cipher.iv, Base64.NO_WRAP))
      .putString(CIPHERTEXT, Base64.encodeToString(sealed, Base64.NO_WRAP))
      .commit()
  }

  /** Null when there is none, or it can no longer be read. */
  @Synchronized
  fun read(context: Context): HubCredential? =
    try {
      val stored = preferences(context, CREDENTIAL_FILE)
      val iv = stored.getString(IV, null)
      val sealed = stored.getString(CIPHERTEXT, null)
      val key = if (iv != null && sealed != null) existingKey() else null
      if (key == null) {
        null
      } else {
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(
          Cipher.DECRYPT_MODE,
          key,
          GCMParameterSpec(TAG_BITS, Base64.decode(iv, Base64.NO_WRAP)),
        )
        val saved = JSONObject(String(cipher.doFinal(Base64.decode(sealed, Base64.NO_WRAP))))
        HubCredential(saved.getString("hubUrl"), saved.getString("snapshotToken"))
      }
    } catch (err: Exception) {
      Log.w(TAG, "could not read the notification credential: ${err.javaClass.simpleName}")
      null
    }

  @Synchronized
  fun clear(context: Context) {
    // Written before returning, so that signing out holds even if the process is killed.
    preferences(context, CREDENTIAL_FILE).edit().clear().commit()
  }

  /**
   * Made once for this install and put on the intents of its own notifications. Other apps can
   * start the launcher activity, but cannot know this.
   */
  @Synchronized
  fun launchProof(context: Context): String {
    val stored = preferences(context, LAUNCH_FILE)
    return stored.getString(PROOF, null)
      ?: UUID.randomUUID().toString().also { stored.edit().putString(PROOF, it).commit() }
  }

  private fun preferences(context: Context, name: String): SharedPreferences =
    context.getSharedPreferences(name, Context.MODE_PRIVATE)

  private fun isUsableHubUrl(hubUrl: String): Boolean =
    try {
      val url = URL(hubUrl)
      (url.protocol == "https" || (BuildConfig.DEBUG && url.protocol == "http")) &&
        url.host.isNotEmpty() &&
        url.userInfo == null &&
        url.query == null &&
        url.ref == null
    } catch (err: Exception) {
      false
    }

  private fun existingKey(): SecretKey? {
    val keyStore = KeyStore.getInstance(KEYSTORE).apply { load(null) }
    return keyStore.getKey(KEY_ALIAS, null) as? SecretKey
  }

  private fun newKey(): SecretKey {
    val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE)
    generator.init(
      KeyGenParameterSpec.Builder(
        KEY_ALIAS,
        KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
      )
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setKeySize(256)
        .build(),
    )
    return generator.generateKey()
  }
}
