/** The iOS code that adds the camera picture to a push. Read by @bacons/apple-targets. */
/** @type {import("@bacons/apple-targets/app.plugin").Config} */
module.exports = {
  type: "notification-service",
  name: "HubNotificationService",
  bundleIdentifier: ".notifications",
  // The app's own minimum. The plugin would otherwise ask for iOS 18.
  deploymentTarget: "16.4",
  entitlements: {
    "keychain-access-groups": [
      "$(AppIdentifierPrefix)me.nverk.hub.notifications",
      "$(AppIdentifierPrefix)me.nverk.hub.push-preview",
    ],
  },
};
