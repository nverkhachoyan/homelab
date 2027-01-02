import Foundation
import Security
import UniformTypeIdentifiers
import UserNotifications

/// Adds the hub's picture to a push. Whatever goes wrong, the text is still delivered.
///
/// The push only names what to show. Where to ask, and the token to ask with, come from the
/// Keychain entry that the app writes (`client/auth/session.ts`).
final class NotificationService: UNNotificationServiceExtension {
  /// Well under the 24 MB that iOS gives this process.
  private static let maxImageBytes = 1_500_000

  // The download and the time limit finish on different threads.
  private let lock = NSLock()
  private var contentHandler: ((UNNotificationContent) -> Void)?
  private var content: UNNotificationContent?
  private var session: URLSession?

  override func didReceive(
    _ request: UNNotificationRequest,
    withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void
  ) {
    lock.lock()
    self.contentHandler = contentHandler
    content = request.content
    lock.unlock()

    guard
      let preview = Preview(userInfo: request.content.userInfo),
      let credential = Credential.read(),
      let url = preview.url(onHub: credential.hubUrl)
    else {
      deliver()
      return
    }

    let configuration = URLSessionConfiguration.ephemeral
    configuration.urlCache = nil
    configuration.httpCookieStorage = nil
    configuration.httpShouldSetCookies = false
    // iOS allows about 30 seconds in all.
    configuration.timeoutIntervalForRequest = 15
    configuration.timeoutIntervalForResource = 20
    let session = URLSession(
      configuration: configuration, delegate: RefuseRedirects(), delegateQueue: nil)

    var download = URLRequest(url: url)
    download.setValue("Bearer \(credential.snapshotToken)", forHTTPHeaderField: "Authorization")
    // A download goes to a file, so an oversized answer never has to fit in memory.
    let task = session.downloadTask(with: download) { file, response, _ in
      self.deliver(Self.attachment(file: file, response: response))
    }

    lock.lock()
    self.session = session
    lock.unlock()
    task.resume()
    session.finishTasksAndInvalidate()
  }

  override func serviceExtensionTimeWillExpire() {
    lock.lock()
    let session = self.session
    lock.unlock()
    deliver()
    session?.invalidateAndCancel()
  }

  /// Hands the notification back to iOS. Only the first call does anything.
  private func deliver(_ attachment: UNNotificationAttachment? = nil) {
    lock.lock()
    let handler = contentHandler
    let original = content
    contentHandler = nil
    content = nil
    session = nil
    lock.unlock()

    guard let handler, let original else { return }
    guard let attachment, let updated = original.mutableCopy() as? UNMutableNotificationContent
    else {
      handler(original)
      return
    }
    updated.attachments.append(attachment)
    handler(updated)
  }

  private static func attachment(file: URL?, response: URLResponse?) -> UNNotificationAttachment? {
    guard
      let file,
      let response = response as? HTTPURLResponse,
      response.statusCode == 200,
      response.mimeType == "image/jpeg"
    else { return nil }

    // iOS goes by the extension, and removes the download when this callback returns.
    let picture = FileManager.default.temporaryDirectory
      .appendingPathComponent(UUID().uuidString + ".jpg")
    do {
      try FileManager.default.moveItem(at: file, to: picture)
      let bytes = try Data(contentsOf: picture, options: .mappedIfSafe)
      if bytes.count >= 3, bytes.count <= maxImageBytes, bytes.starts(with: [0xFF, 0xD8]) {
        return try UNNotificationAttachment(
          identifier: "preview",
          url: picture,
          options: [UNNotificationAttachmentOptionsTypeHintKey: UTType.jpeg.identifier]
        )
      }
    } catch {}
    try? FileManager.default.removeItem(at: picture)
    return nil
  }
}

/// What the push asks to see.
private struct Preview {
  let plugin: String
  let query: [URLQueryItem]

  /// Nil unless the push names a plugin and an event or camera, with nothing the hub would refuse.
  init?(userInfo: [AnyHashable: Any]) {
    let data = Self.data(in: userInfo)
    guard
      let plugin = data["plugin"] as? String,
      !plugin.isEmpty,
      plugin.count <= 64,
      plugin.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "_" || $0 == "-") })
    else { return nil }

    var query: [URLQueryItem] = []
    for name in ["eventId", "camera", "label"] {
      guard let raw = data[name] else { continue }
      // The same limits as `server/routes/push-preview.ts`.
      guard
        let value = raw as? String,
        !value.isEmpty,
        value.utf16.count <= 128,
        !value.unicodeScalars.contains(where: { $0.properties.generalCategory == .control })
      else { return nil }
      query.append(URLQueryItem(name: name, value: value))
    }
    guard query.contains(where: { $0.name != "label" }) else { return nil }

    self.plugin = plugin
    self.query = query
  }

  /// Expo puts a push's `data` under `body`.
  private static func data(in userInfo: [AnyHashable: Any]) -> [AnyHashable: Any] {
    if let body = userInfo["body"] as? [AnyHashable: Any] { return body }
    if let body = userInfo["body"] as? String,
      let parsed = try? JSONSerialization.jsonObject(with: Data(body.utf8)) as? [String: Any]
    {
      return parsed
    }
    return userInfo["data"] as? [AnyHashable: Any] ?? userInfo
  }

  func url(onHub hubUrl: String) -> URL? {
    guard
      var components = URLComponents(string: hubUrl),
      let host = components.host, !host.isEmpty,
      components.user == nil, components.password == nil
    else { return nil }
    let scheme = components.scheme?.lowercased()
    #if DEBUG
      guard scheme == "https" || scheme == "http" else { return nil }
    #else
      guard scheme == "https" else { return nil }
    #endif

    var path = components.path
    while path.hasSuffix("/") { path.removeLast() }
    components.path = path + "/api/push-preview/\(plugin)/snapshot"
    components.queryItems = query
    // The hub reads a bare "+" as a space.
    components.percentEncodedQuery = components.percentEncodedQuery?
      .replacingOccurrences(of: "+", with: "%2B")
    components.fragment = nil
    return components.url
  }
}

private struct Credential: Decodable {
  let hubUrl: String
  let snapshotToken: String

  /// The query has to match how `expo-secure-store` files an item that needs no authentication.
  static func read() -> Credential? {
    guard
      let accessGroup = Bundle.main.object(forInfoDictionaryKey: "HubKeychainAccessGroup")
        as? String,
      !accessGroup.isEmpty,
      !accessGroup.contains("$(")
    else { return nil }

    let key = Data("hub-push-preview".utf8)
    let query: [CFString: Any] = [
      kSecClass: kSecClassGenericPassword,
      kSecAttrService: "me.nverk.hub.push-preview:no-auth",
      kSecAttrAccount: key,
      kSecAttrGeneric: key,
      kSecAttrAccessGroup: accessGroup,
      kSecMatchLimit: kSecMatchLimitOne,
      kSecReturnData: kCFBooleanTrue as Any,
    ]
    var item: CFTypeRef?
    guard
      SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess,
      let data = item as? Data,
      let credential = try? JSONDecoder().decode(Credential.self, from: data),
      !credential.snapshotToken.isEmpty
    else { return nil }
    return credential
  }
}

/// The token goes to the hub that issued it and nowhere that the hub's answer points.
private final class RefuseRedirects: NSObject, URLSessionTaskDelegate {
  func urlSession(
    _ session: URLSession,
    task: URLSessionTask,
    willPerformHTTPRedirection response: HTTPURLResponse,
    newRequest request: URLRequest,
    completionHandler: @escaping (URLRequest?) -> Void
  ) {
    completionHandler(nil)
  }
}
