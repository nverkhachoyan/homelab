# Homelab Hub

A small, self-hosted dashboard and automation hub. The core handles sign-in, settings, MQTT, storage
and notifications. Everything that talks to a device or service is a plugin, in one folder.

It is meant for people who are happy to edit a config file and a bit of TypeScript.

## Layout

| Path | What is in it |
|---|---|
| `server/` | The core. It knows nothing about specific devices. |
| `server/sdk.ts` | Everything a plugin's server side can use. |
| `client/` | The Expo app for web, iOS and Android: sections, header, alerts, shared components and hooks. |
| `client/sdk.ts` | Everything a plugin's cards can use. |
| `plugins/<id>/` | One integration: device code, cards, types and tests. |
| `hub.example.yaml` | A starting point for your `hub.yaml`. |

## Run it

This needs Node 24 and pnpm.

```sh
pnpm install
cp hub.example.yaml hub.yaml          # then edit it
pnpm build
HUB_DB_URL=postgres://hub:...@localhost:5432/hub HUB_API_TOKEN=change-me MQTT_PASSWORD=... JELLYFIN_API_KEY=... pnpm start
```

The hub needs PostgreSQL, which holds everything it remembers. It creates its own tables on startup.

`pnpm build` compiles the server and exports the web app to `dist/web`, which the hub serves.

`HUB_CONFIG` points to a config file elsewhere. In the container image it is `/etc/hub/hub.yaml`:

```sh
docker build -t homelab-hub .
docker run -p 8080:8080 --env-file .env \
  -v ./hub.yaml:/etc/hub/hub.yaml:ro homelab-hub
```

Every request (except `/healthz`, `/readyz`, `/api/auth/*`, and the SPA shell when OIDC is enabled) requires
one of:

- **Pocket ID / OIDC passkey sign-in** (when `oidc:` is configured): standard
  Authorization Code + PKCE flow via `/api/auth/login` → `/api/auth/callback`, backed by PostgreSQL
  `users` and sliding `sessions` tables (`HttpOnly; SameSite=Lax` cookie for web, with `Origin` /
  `Sec-Fetch-Site` CSRF protection). For a native mobile (Expo) client, pass
  `?redirectUri=hub://auth/callback` to `/api/auth/login` and exchange the returned single-use
  handoff code at `POST /api/auth/exchange` for a long-lived `Bearer` session token. Add a PKCE
  `codeChallenge` (S256) to the login request, as the app does, and the exchange also needs the
  matching `codeVerifier`. A failed sign-in returns to the same URL with `?authError=<code>`. The
  allowed URL schemes are `oidc.mobileRedirectSchemes` (default `[hub]`); add `exp` on a development
  hub to use Expo Go.
  Auth rate limiting defaults to `trustProxy: none` (socket peer IP only). Set `trustProxy: forwarded`
  behind a reverse proxy that strips untrusted `X-Forwarded-For` headers (with optional
  `trustedProxyCidrs` to skip trusted upstream proxy hops and ignore headers from untrusted peers),
  or `trustProxy: cloudflare` only when all traffic arrives exclusively through Cloudflare.
- **Scoped Bearer tokens**: configure either a single full-access `apiToken` or named scoped
  `tokens` (`notify` for `/speak` and `/announce`, `mcp` for `/mcp` — where each tool also checks
  its own `notify`, `read`, or `control` scope and plugin permissions — `read` for `GET /api/*`,
  `control` for mutating `/api/*`, `admin` for everything).
- **Cloudflare Access** (optional / transitional): verified via `Cf-Access-Jwt-Assertion`.

For local work, `pnpm dev:db` starts PostgreSQL in Docker and keeps its data in a volume
(`docker compose down -v` deletes it). A `hub.yaml` for it can be as small as this:

```yaml
apiToken: dev
database:
  url: postgres://hub:hub@127.0.0.1:5433/hub
plugins: {}
```

Then `DEV_BYPASS_AUTH=true pnpm dev:server` watches `server/` and `plugins/` and
restarts the hub on changes (with auth disabled and a dev-safe MQTT `clientId`, also overridable via
`MQTT_CLIENT_ID`), while `pnpm dev:web` serves the web app with live reload and proxies API calls to
`HUB_URL` (default `http://127.0.0.1:8080`).

### Health checks, logging, and database migrations

- `GET /healthz` is the liveness probe (`200` while alive, `503` while shutting down).
- `GET /readyz` is the readiness probe (`200` when ready, `503` while shutting down or when
  PostgreSQL fails a short-timeout `SELECT 1` check).
- Server logs flow through `server/logger.ts` with configurable `LOG_LEVEL` (`debug`, `info`,
  `warn`, `error`; default `info`) and `LOG_FORMAT` (`text` default, or `json` for structured logs).
- PostgreSQL tables are managed with Drizzle ORM (`server/db/schema.ts` and SQL migrations under
  `server/db/migrations/`). After editing `server/db/schema.ts`, run `pnpm db:generate` to create a
  new migration. Migrations apply automatically on startup.
- Optional `database.retention` settings in `hub.yaml` bound append-only history tables
  (`activityDays: 90`, `notificationsDays: 90`, `thermostatEventsDays: 365`,
  `solarSamplesDays: 30`; `solar_days` daily rollups are kept indefinitely).

## Mobile app

The app in `client/` is built with [EAS](https://docs.expo.dev/build/introduction/) or locally with
Xcode. Run these in `client/`:

```sh
pnpm dlx eas-cli login
pnpm dlx eas-cli build --profile development --platform ios   # with the developer menu
pnpm dlx eas-cli build --profile preview --platform ios       # for registered devices
pnpm dlx eas-cli build --profile production --platform ios --auto-submit   # TestFlight
```

`production` raises the build number by itself.

iOS builds include a Notification Service Extension (`HubNotificationService`, bundle ID
`me.nverk.hub.notifications`) configured via `@bacons/apple-targets` so preview pictures can be
fetched on-device. Both the main app (`me.nverk.hub`) and the extension share the Keychain Access
Group `<APPLE_TEAM_ID>.me.nverk.hub.push-preview`, while `$(AppIdentifierPrefix)me.nverk.hub` stays
first on the main app so `hub-session` remains isolated from the extension. Never commit a Team ID
to git:

- **Local Xcode:** export `APPLE_TEAM_ID=<your-team-id>` before running
  `pnpm --filter hub-client exec expo prebuild --platform ios --clean`, Metro, and device builds
  (`xcodebuild ... -allowProvisioningUpdates` or `pnpm --filter hub-client ios --device`) so Xcode
  signs both `me.nverk.hub` and `me.nverk.hub.notifications` and embeds `pushPreviewKeychainGroup`.
  Without `APPLE_TEAM_ID`, notification pictures are silently disabled.
- **EAS Build:** set `APPLE_TEAM_ID` as an EAS environment variable for `development`, `preview`,
  and `production` builds. `app.config.ts` declares the extension under
  `extra.eas.build.experimental.ios.appExtensions`; run `eas credentials -p ios` to register or sync
  the `me.nverk.hub.notifications` App ID and provisioning profile.

Android can receive notifications only with two files from the Firebase project, both kept out of git:

- `google-services.json` for `me.nverk.hub`, saved in `client/` before `expo prebuild`. For a build on
  EAS, upload it as the file variable `GOOGLE_SERVICES_JSON`.
- The key of a service account, uploaded with `eas credentials -p android` as the FCM V1 key.

### Alerts on the dashboard

They are shown to everyone who may view the plugin. Anyone who is signed in can
dismiss one, which hides it for them alone, on all their devices, until it happens again. That is
`POST /api/alerts/dismiss` with the `id` from `/api/status`.

### Push notifications

The app asks for permission after sign-in and registers its Expo push token with the hub. This needs
`oidc:`, and a real device with a build from above, not Expo Go.

| Notification | Who can get it |
|---|---|
| Doorbell rings, and people seen by a camera | Users who may view `frigate` |
| Power cut, or a low UPS battery | Admins |
| Every other dashboard alert | Admins |

Everyone gets all of these until they turn some off under Phone alerts in the account menu, which is
`GET` and `PATCH /api/alert-settings`. The gate lock sends nothing: what happens to it is only in the activity list.
For silence at night, use the phone's own Focus or Do Not Disturb.

One alert can also be snoozed for a while, for yourself only. Until the snooze ends, the hub leaves
that push off your phones. The dashboard and Alexa announcements are not affected.

- `POST /api/alerts/snooze` takes `{ alertId, durationMinutes?, scope? }`, for an alert in your settings.
  It lasts 15 minutes unless `durationMinutes` (1 to 480) says otherwise, and `scope` narrows it to one
  camera. Snoozing again replaces the snooze.
- `DELETE /api/alerts/snooze` takes `{ alertId, scope? }` or the same as a query, and ends exactly that
  snooze: clearing the whole alert leaves camera snoozes running.
- `GET /api/alert-settings` has `snoozedUntil` on an alert that is snoozed as a whole, and lists every
  running snooze in `snoozes`.

Phone alerts shows each running snooze under its alert, with an **Unsnooze** button.

A long press on a notification on iPhone, or expanding one on Android, offers these buttons:

| Notification | Buttons |
|---|---|
| Doorbell rings | **Watch Live**, **Snooze 15m**, and **Unlock Gate** for those who may control the gate |
| A person is seen | **View Event**, **Snooze 15m** |
| Problems (admins) | **Dismiss** |

Unlock Gate asks for the phone to be unlocked, opens the app, and unlocks only after you confirm
there. Snooze and Dismiss leave the app closed: `client/modules/hub-notifications` sends them from
native code with the notification credential, as JavaScript may not be running, or iOS may suspend
the app before it gets a request out.

They are sent through Expo's push service. Set `EXPO_ACCESS_TOKEN` if the Expo project requires
one. Signing out, revoking a session or disabling a user stops them for that device.

With a current build, Expo sees no images: no picture, link or token is in a push, and the phone
fetches the picture from the hub itself.

- **iOS:** Expo and APNs see only notification text, camera names and event IDs — never an image
  URL or token. Push payloads set `mutableContent: true`, and the on-device Notification Service
  Extension (`me.nverk.hub.notifications`) reads the snapshot-only per-device credential from the
  shared Keychain Access Group (`AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY`) and fetches the JPEG
  directly from the hub (`GET /api/push-preview/<plugin>/snapshot`).
- **Android:** a build that registers `android-native-fcm` gets nothing but data, with a relative
  `previewPath`. The app's own `FirebaseMessagingService` (`client/modules/hub-notifications`) draws
  the notification, also while the app is closed, and fetches the JPEG from the hub with the same
  credential, which it keeps encrypted under an Android Keystore key.
- **Older Android builds**, without `android-native-fcm`, are the exception: the hub attaches a
  10-minute recipient-scoped HMAC-signed preview URL in `richContent.image` (served with
  `Cache-Control: no-store` and paired with Expo push `ttl: 600`). Once no such build is left, delete
  that branch of `previewFields` and its signer in `server/expo-push.ts`. The signed tokens
  themselves stay, for Web Push.

Both ways of asking for a picture enforce live user status and plugin read permissions, and preview
tokens are kept out of request and error logs.

The hub persists accepted Expo push tickets in PostgreSQL, checks delivery receipts once they are
due (15 minutes after sending, surviving restarts), deletes `DeviceNotRegistered` tokens, and logs
other delivery refusals under `[expo-push]`. `InvalidCredentials` means that the Expo project has
no valid push key for that platform: check it with `eas credentials`.

- `POST /api/devices/push-token` takes
  `{ token, platform: "ios" | "android", deviceName?, capabilities? }` and returns
  `{ ok: true, snapshotToken }`. `capabilities` says what the app build can do with a push
  (`android-native-fcm`, `actions-v1`), and each registration replaces the last.
- The snapshot token is a per-device credential for a notification: it fetches preview images, and
  as `Authorization: Bearer` it may `POST /api/alerts/snooze` and `POST /api/alerts/dismiss` for its
  user. It does not sign in to anything else, so it never reaches the gate lock or the rest of the
  API. Only its hash is stored, registering the device again replaces it, and it stops working with
  its session or when its user is disabled.
- `DELETE /api/devices/push-token` takes `{ token }` or `?token=`, and removes only your own devices.
- `GET /api/push-preview/<plugin>/snapshot` returns the picture for a notification, as a JPEG. It needs
  no session, but either a snapshot token as `Authorization: Bearer` (with `eventId`, `camera` and
  `label` in the query), or a short-lived signed link as `?token=` (which needs `oidc:`). Either way the
  user must still be active and allowed to view the plugin.

The push about a person waits up to 2 seconds for Frigate to have a picture. Doorbell pushes do not
wait. The picture is the event's snapshot, or else the camera's current one, or else the last one
received over MQTT.

## Settings

- A plugin runs only if it is listed under `plugins:` in `hub.yaml`. Cards appear in that order
  within their section.
- `${NAME}` is replaced by an environment variable, so secrets stay out of the file.
- Each plugin's settings are the `settings` schema at the top of its `server.ts`.
- A plugin with wrong settings shows an error on the dashboard. The rest of the hub keeps working.
- `database:` is required. A `dataDir:` from an older `hub.yaml` is ignored.
- Pinned certificates in `HUB_DEVICE_CERTS_FILE` are checked automatically and raise a hub alert
  within 30 days of expiration.

## Included plugins

| Plugin | Talks to | Notes |
|---|---|---|
| `alexa` | Speaks and announces on Echo speakers | Uses an unofficial API. [Sign-in](plugins/alexa/README.md) |
| `frigate` | Frigate over MQTT, and optionally its HTTP API | Can announce a doorbell. [Video](#frigate-video) |
| `gate-lock` | A TTLock Bluetooth lock | Needs the program in `bridge/`, and an ESP32 if that runs too far from the lock. [Setup](plugins/gate-lock/README.md) |
| `homekit-thermostat` | A HomeKit thermostat on your network | Fahrenheit only. [Pairing](plugins/homekit-thermostat/README.md) |
| `kubernetes` | In-cluster Kubernetes (`k3s`) nodes, pods, and disk space | Uses a read-only ServiceAccount |
| `matter` | Matter lights and blinds, through a Matter server | [Adding devices](plugins/matter/README.md) |
| `media` | Jellyfin, and optionally Real-Debrid / Jellyseerr / Radarr / Sonarr / Decypharr | |
| `notion-tasks` | A Notion tasks database | Expects the property names in `tasks.ts` |
| `nut-ups` | A NUT `upsd` UPS server over TCP | Announces power loss and low battery |
| `proxmox-backup` | Proxmox Backup Server | A read-only token is enough |
| `proxmox-ve` | A Proxmox VE cluster | Read-only `PVEAuditor` token |
| `sunpower` | SunPower PVS6 solar monitor (plus optional Enphase IQ Gateway) | |
| `unifi` | A UniFi router | Read-only |
| `vangogh-diffuser` | A Vangogh Bluetooth scent diffuser | Needs the program in `bridge/` near the diffuser. [Setup](plugins/vangogh-diffuser/README.md) |

`sunpower`, `unifi`, `proxmox-backup`, `proxmox-ve`, and `frigate` with an `https` url use HTTPS with self-signed certificates.
Save the certificates in one PEM file and set `HUB_DEVICE_CERTS_FILE` to its path.

### Frigate video

With only MQTT, `frigate` shows new events and the latest snapshots. Set `url` to add past events,
clips, recordings and live images:

| Setting | Use |
|---|---|
| `url` | Frigate's address, such as `https://192.168.1.22:8971` |
| `username`, `password` | A Frigate user. The `viewer` role is enough. Leave both out if Frigate has no sign-in |
| `certificateName` | The name on Frigate's pinned certificate, if it differs from the host in `url` |

The hub signs in to Frigate and passes everything on under `/api/plugins/frigate/`, so viewers only
need access to the hub.

- Live video uses WebRTC and needs a go2rtc stream with the camera's name. A second stream called
  `<name>_sub` becomes the low-bandwidth choice. The hub only passes the offer and answer on: the video
  goes straight from Frigate to the viewer, so port 8555 must be reachable. Without WebRTC, as in Expo
  Go, the app shows a new image every second.
- The timeline reaches as far back as Frigate has video, which its `record` settings decide. Frigate
  is asked which days and hours that is, so nothing changes in the hub when it keeps more or less.
  Days are loaded one at a time, and follow the time zone of the viewer.
- Recordings play up to an hour at a time. Gaps are drawn as gaps, and playback skips them. Scrubbing
  shows Frigate's small preview videos, and a sharp still once it stops.
- Frigate makes clips while sending them and ignores `Range`, so they may not be seekable. The app
  plays the recording instead, and uses clips to save and share, up to 10 minutes each.
- Two-way talk works for doorbells, over a connection of its own that opens with the Talk button and
  closes with it. go2rtc needs a source that accepts sound, such as the camera's RTSP address.

| Route under `/api/plugins/frigate/` | Access |
|---|---|
| `POST cameras/<name>/webrtc` | View. Refuses offers that could send sound or video |
| `POST cameras/<name>/talk` | View for people, control for API tokens. Accepts only offers for two-way sound |
| `GET cameras/<name>/days?timezone=<zone>` | View. The days with video, and how much of it every hour has |
| `GET cameras/<name>/recordings?after=<time>&before=<time>` | View. What was recorded in up to 26 hours |
| `GET cameras/<name>/previews?after=<time>&before=<time>` | View. The small videos and pictures to scrub through |
| `GET cameras/<name>/previews/<file>` | View. One of those |
| `GET cameras/<name>/clip/<start>/<end>` | View. A stretch of video to save |
| `GET cameras/<name>/stills/<time>/<size>` | View. A picture from the recordings |

Both `POST` routes take the SDP as `application/sdp` or as JSON `{ "sdp": "..." }`.

## Write a plugin

Create `plugins/<id>/` and list `<id>` in `hub.yaml`. There is nothing else to register.

- `ui.tsx` holds the cards, made of React Native components. Its helpers go in `ui/`. All other files
  run on the server.
- A file ending in `.ios.tsx` replaces the one without it on iOS, and has to export the same things. It
  can import types from the file it replaces, but nothing else: on iOS that import leads back to
  itself. Icons go through `Icon` from the SDK, which shows the SF Symbol listed in
  `client/lib/symbols.ios.ts`.
- Import only your own files, npm packages and the SDK for that kind of file: `client/sdk` in `ui.tsx`
  and `ui/`, `server/sdk` everywhere else. This also applies to the files you import. A test enforces
  this.
- Leave out `ui.tsx` if the plugin has no card.

`plugins/weather/types.ts`

```ts
export interface Weather {
  temperature: number | null;
}
```

`plugins/weather/server.ts`

```ts
import { definePlugin, z } from "../../server/sdk.js";
import type { Weather } from "./types.js";

export default definePlugin({
  settings: z.strictObject({ url: z.url() }),

  setup({ settings, every }) {
    let weather: Weather = { temperature: null };

    every(10 * 60_000, async () => {
      const response = await fetch(settings.url);
      weather = (await response.json()) as Weather;
    });

    return {
      routes: (app) => app.get("/status", (c) => c.json(weather)),
      alerts: () => ((weather.temperature ?? 0) > 38 ? ["It is very hot outside."] : []),
    };
  },
});
```

`plugins/weather/ui.tsx`

```tsx
import { CloudSun } from "lucide-react-native";
import { Card, HomeCard, pluginApi, Text, usePolling, type PluginUi } from "../../client/sdk";
import type { Weather } from "./types.js";

const getStatus = () => pluginApi("weather").get<Weather>("status");

function WeatherCard() {
  const { data, error } = usePolling(getStatus, 60_000);
  return (
    <Card icon={CloudSun} title="Weather" error={error}>
      <Text size={24}>{`${data?.temperature ?? "—"}°`}</Text>
    </Card>
  );
}

function HomeWeather() {
  const polled = usePolling(getStatus, 60_000);
  const { data } = polled;
  return (
    <HomeCard
      polled={polled}
      icon={CloudSun}
      title="Weather"
      section="devices"
      value={data && `${data.temperature ?? "—"}°`}
    />
  );
}

export default {
  icon: CloudSun,
  section: "devices",
  cards: [WeatherCard],
  home: { climate: HomeWeather },
} satisfies PluginUi;
```

`section` picks the page that holds the cards: `overview`, `devices`, `cameras`, `solar`, `media`
or `system`.
The list is in `client/sections.ts`, and a page without cards is hidden. `home` optionally offers
something for a place on the Overview, whose fixed order is in `client/lib/home.ts`. Add a place there
if none fits. If what it shows there already says what some of the plugin's alerts say, `homeSays`
keeps those from being shown twice. Pass a function defined outside the component to
`usePolling`, because the last answer is remembered for each function.

### What `setup` receives

| Name | Use |
|---|---|
| `settings` | Your validated settings |
| `every(ms, task)` | Run a task now and then repeatedly. Failures are logged, and runs never overlap |
| `store(name)` | Keep JSON in PostgreSQL, in the `kv_store` row `<id>-<name>` |
| `db` | The Drizzle database, for plugins with tables of their own in `server/db/schema.ts` |
| `mqtt` | `subscribe` and `publish` |
| `events` | Send events to, and receive them from, other plugins. The list is in `server/events.ts` |
| `notify(...)` | Speak through whichever plugin provides a speaker |
| `pushToEligible(...)` | Push to the phones of users who may view the plugin and want this `alert`, one of its `phoneAlerts` |
| `recordActivity(...)` | Add an entry to the activity list, unless activity is turned off for the plugin |
| `invalidate()` | Tell open pages to load the plugin's data again |
| `log` | Log lines prefixed with the plugin's id |

### What `setup` can return

All of these are optional: `routes` (served under `/api/plugins/<id>/`), `alerts` (what is wrong, as text
or as `{ message, urgent, quiet, since }`, where a `quiet` one is only kept in the activity list, and `since`
tells apart two times that the same thing went wrong), `phoneAlerts` (what people can turn off),
`announces` (true if the plugin speaks through `notify`, so that admins can mute it), `pushPreview` (the
picture for a push's `preview`), `pill` (a status on
the System page, and in the header when it is a problem), `speaker`, `tools` (for AI agents, served at
`/mcp`), `stop`, `readOnlyPosts` and `viewerPosts`. Requests other than `GET` need control of the plugin, except `POST`
to a path that matches one of `readOnlyPosts`, such as `/^\/search$/`.
`viewerPosts` does the same for signed-in people only, and API tokens still need control.

`getUser(c)` from the SDK returns the signed-in person behind a request, for routes that need more than
control of the plugin. API tokens are not a person, so it returns nothing for them.

## Check your changes

```sh
pnpm lint && pnpm -r typecheck && pnpm -r build && pnpm -r test
```

Format files and apply safe lint fixes with `pnpm format`.
