import { existsSync } from "node:fs";
import path from "node:path";
import type { ConfigContext, ExpoConfig } from "expo/config";

/** Android needs this file from Firebase for push notifications. It is not in git. */
const googleServicesFile =
  process.env.GOOGLE_SERVICES_JSON ?? path.join(__dirname, "google-services.json");

/** Extends app.json. */
export default ({ config }: ConfigContext): ExpoConfig => ({
  ...(config as ExpoConfig),
  android: {
    ...config.android,
    ...(existsSync(googleServicesFile) && { googleServicesFile }),
  },
});
