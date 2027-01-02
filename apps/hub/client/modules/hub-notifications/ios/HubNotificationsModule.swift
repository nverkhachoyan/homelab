import ExpoModulesCore
import Foundation
import Security
import UserNotifications

// Answers the notification buttons that leave the app closed. `expo-notifications` tells iOS that
// it is done as soon as it has told JavaScript, and iOS may then suspend the app before a request
// from there is sent. There is nothing here for JavaScript to call.

public class HubNotificationsModule: Module {
  public func definition() -> ModuleDefinition {
    Name("HubNotifications")

    OnCreate {
      HubNotificationCenterDelegate.shared.install()
    }
  }
}

public class HubNotificationsAppDelegateSubscriber: ExpoAppDelegateSubscriber {
  public func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    // A button can start the app in the background, and iOS reports it right after this.
    HubNotificationCenterDelegate.shared.install()
    return true
  }
}

/// Stands in front of the delegate of `expo-notifications`, and passes on all but its own buttons.
/// It has to be in front: that delegate ends every response itself, whatever is behind it does.
final class HubNotificationCenterDelegate: NSObject, UNUserNotificationCenterDelegate {
  static let shared = HubNotificationCenterDelegate()

  private weak var forwarded: UNUserNotificationCenterDelegate?

  func install() {
    guard Thread.isMainThread else {
      DispatchQueue.main.async { self.install() }
      return
    }
    let center = UNUserNotificationCenter.current()
    // Only on top of another delegate, and only once. `expo-notifications` passes calls on to
    // whatever it replaces, so wrapping it from both sides would send them round for ever.
    guard forwarded == nil, let current = center.delegate, current !== self else { return }
    forwarded = current
    center.delegate = self
  }

  func userNotificationCenter(
    _ center: UNUserNotificationCenter,
    didReceive response: UNNotificationResponse,
    withCompletionHandler completionHandler: @escaping () -> Void
  ) {
    if let action = BackgroundAction(rawValue: response.actionIdentifier) {
      // Not passed on, so that nothing ends the response early or sends the request again.
      action.send(
        about: response.notification.request.content.userInfo, then: completionHandler)
      return
    }
    let passedOn: Void? = forwarded?.userNotificationCenter?(
      center, didReceive: response, withCompletionHandler: completionHandler)
    if passedOn == nil {
      completionHandler()
    }
  }

  func userNotificationCenter(
    _ center: UNUserNotificationCenter,
    willPresent notification: UNNotification,
    withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
  ) {
    let passedOn: Void? = forwarded?.userNotificationCenter?(
      center, willPresent: notification, withCompletionHandler: completionHandler)
    if passedOn == nil {
      completionHandler([])
    }
  }

  func userNotificationCenter(
    _ center: UNUserNotificationCenter,
    openSettingsFor notification: UNNotification?
  ) {
    forwarded?.userNotificationCenter?(center, openSettingsFor: notification)
  }
}

/// The buttons that are answered here. `client/lib/push.ts` names them too. Unlocking the gate is
/// not one of them and must not become one.
private enum BackgroundAction: String {
  case snooze = "snooze_15m"
  case dismiss

  private var path: String {
    switch self {
    case .snooze: return "/api/alerts/snooze"
    case .dismiss: return "/api/alerts/dismiss"
    }
  }

  /// What to tell the hub, or nil if the push does not say which alert it was about.
  private func body(from data: [AnyHashable: Any]) -> [String: Any]? {
    func text(_ name: String) -> String? {
      guard let value = data[name] as? String, !value.isEmpty else { return nil }
      return value
    }
    switch self {
    case .snooze:
      guard let alertId = text("snoozeAlertId") else { return nil }
      var body: [String: Any] = ["alertId": alertId, "durationMinutes": 15]
      // The people alert is snoozed one camera at a time.
      if alertId == "frigate/people", let camera = text("camera") {
        body["scope"] = camera
      }
      return body
    case .dismiss:
      guard let id = text("alertId") else { return nil }
      return ["id": id]
    }
  }

  /// Calls `done` once the hub has answered or cannot be reached, as iOS may suspend the app then.
  func send(about userInfo: [AnyHashable: Any], then done: @escaping () -> Void) {
    let completion = Completion(done)
    guard
      let body = body(from: Self.data(in: userInfo)),
      let json = try? JSONSerialization.data(withJSONObject: body),
      let credential = Credential.read(),
      let url = credential.url(path: path)
    else {
      NSLog("[hub-notifications] could not ask the hub to %@", rawValue)
      completion.call()
      return
    }

    let configuration = URLSessionConfiguration.ephemeral
    configuration.urlCache = nil
    configuration.httpCookieStorage = nil
    configuration.httpShouldSetCookies = false
    configuration.timeoutIntervalForRequest = 10
    configuration.timeoutIntervalForResource = 12
    let session = URLSession(
      configuration: configuration, delegate: RefuseRedirects(), delegateQueue: nil)

    var request = URLRequest(url: url)
    request.httpMethod = "POST"
    request.setValue("Bearer \(credential.snapshotToken)", forHTTPHeaderField: "Authorization")
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.httpBody = json

    let name = rawValue
    session.dataTask(with: request) { _, response, error in
      if let status = (response as? HTTPURLResponse)?.statusCode {
        NSLog("[hub-notifications] the hub answered %@ with %ld", name, status)
      } else {
        NSLog(
          "[hub-notifications] %@ did not reach the hub: %@", name,
          error?.localizedDescription ?? "no answer")
      }
      session.finishTasksAndInvalidate()
      completion.call()
    }.resume()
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
}

/// Runs a completion handler of iOS once, on the main thread.
private final class Completion {
  private let lock = NSLock()
  private var handler: (() -> Void)?

  init(_ handler: @escaping () -> Void) {
    self.handler = handler
  }

  func call() {
    lock.lock()
    let handler = self.handler
    self.handler = nil
    lock.unlock()

    guard let handler else { return }
    DispatchQueue.main.async { handler() }
  }
}

/// The same Keychain entry that `targets/notification-service` reads for pictures.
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

  /// Nil unless the saved address is one that the token may be sent to.
  func url(path: String) -> URL? {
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

    var base = components.path
    while base.hasSuffix("/") { base.removeLast() }
    components.path = base + path
    components.query = nil
    components.fragment = nil
    return components.url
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
