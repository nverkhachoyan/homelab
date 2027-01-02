import { existsSync } from "node:fs";
import path from "node:path";
import type { ConfigContext, ExpoConfig } from "expo/config";

/** Android needs this file from Firebase for push notifications. It is not in git. */
const googleServicesFile =
  process.env.GOOGLE_SERVICES_JSON ?? path.join(__dirname, "google-services.json");

/** Lets EAS Build make the App ID and profile of the notification extension. */
const appExtensions = [
  {
    targetName: "HubNotificationService",
    bundleIdentifier: "me.nverk.hub.notifications",
    entitlements: {
      "keychain-access-groups": [
        "$(AppIdentifierPrefix)me.nverk.hub.notifications",
        "$(AppIdentifierPrefix)me.nverk.hub.push-preview",
      ],
    },
  },
];

/** Extends app.json. */
export default ({ config }: ConfigContext): ExpoConfig => {
  // Not in git. Without it the iOS app is unsigned and shows no pictures in notifications.
  const appleTeamId = process.env.APPLE_TEAM_ID?.trim() || undefined;
  return {
    ...(config as ExpoConfig),
    ios: { ...config.ios, ...(appleTeamId && { appleTeamId }) },
    android: {
      ...config.android,
      ...(existsSync(googleServicesFile) && { googleServicesFile }),
    },
    extra: {
      ...config.extra,
      ...(appleTeamId && {
        pushPreviewKeychainGroup: `${appleTeamId}.me.nverk.hub.push-preview`,
      }),
      eas: { ...config.extra?.eas, build: { experimental: { ios: { appExtensions } } } },
    },
  };
};
