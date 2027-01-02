# Homelab Architecture

Compact reference for the cluster layout, workloads, storage, and networking.

## Infrastructure (Proxmox)

Five-node Proxmox cluster (`zeus` `.11`, `poseidon` `.12`, `athena` `.13`, `hera` `.14`, `apollo` `.15` on `192.168.1.0/24`) managed via OpenTofu (`proxmox/`) and Ansible (`ansible/`):

- **`zeus` (`192.168.1.11`)**: `k3s-server-01` (`192.168.1.21`, 4 vCPU, 16 GB RAM, Intel GVT-g vGPU `i915-GVTg_V5_4` for Quick Sync) and NUT UPS server.
- **`poseidon` (`192.168.1.12`)**: `frigate` NVR VM (`192.168.1.22`, whole-iGPU passthrough for OpenVINO detection, doorbell webhook + face recognition, accessible at `frigate.nverk.me` via Cloudflare Tunnel + Access Service Token with direct TCP/UDP `8555` port forward + `stun:8555` for remote WebRTC/two-way talk, and over Tailscale).
- **`athena` (`192.168.1.13`)**: Proxmox Backup Server (PBS), offsite restic backup runner, and centralized kernel log server.
- **`hera` (`192.168.1.14`)**: `akademos` general VM (`192.168.1.23`).
- **`apollo` (`192.168.1.15`)**: no VMs.

## Home network (Dream Router 7)

Set up by hand in the UniFi UI, not in OpenTofu. Download a router backup after changing it.

| Network | VLAN | Range | Firewall zone | For |
|---|---|---|---|---|
| `Default` | none | `192.168.1.0/24` | Internal | Servers, computers, phones, and devices that talk to something at home |
| `IoT` | 20 | `192.168.20.0/24` | IoT | Smart devices that only need the internet |

Each network has its own Wi-Fi name, and the one a device joins decides its network. `IoT` has no IPv6.

### Firewall between zones
| From → to | Result | Why |
|---|---|---|
| Internal → IoT | Allowed, replies included | Phones can control devices directly |
| IoT → Internal | Blocked, except those replies | A hacked device can't reach the servers or computers |
| IoT → the router | Only DNS (53), DHCP (67) and mDNS (5353) | Devices need these, but not the admin page |
| IoT → internet | Allowed | Vendor clouds and notifications |

- The allow rule for the router's services must stay above the rule that blocks the rest: the first match wins.
- The separate zone does the isolating. In the Internal zone, a VLAN's traffic to `Default` would be allowed.
- Devices on the same network talk directly, so these rules don't apply between two IoT devices.
- Public `*.nverk.me` addresses still work from `IoT`, because they go through Cloudflare. Their own logins protect them.

### What stays on `Default`
Before moving a device, check whether it starts connections to something at home or the hub reaches it by IP.
- **Echo**: its Thread radio connects the Matter devices.
- **Matter devices and `matter-pi`**: they need to share a network.
- **Thermostat and solar monitors**: the hub reaches them by IP. Moving one means updating `hub.yaml` and the hub's network policy.
- **Gate ESP32 (`192.168.1.17`)**: `matter-pi` reaches the gate lock through it.
- **Doorbell camera**: calls a webhook on the Frigate VM, so it would need its own firewall exception.

## Kubernetes (`k3s-server-01`)

### Network policies
`data`, `auth`, `automation`, `media`, `cloudflared` and `traefik` deny all ingress and egress by default, then allow named flows in each namespace's `networkpolicy.yaml` (or Traefik's `values.yaml`). `metallb-system` has no policies.
- Add a rule with every new connection. The hub's LAN targets are listed by IP, so keep them in step with `hub.yaml`.
- `media` pods reach each other, DNS and the public internet, not the LAN or other namespaces; `decypharr` accepts port `8282` only from `radarr`, `sonarr` and `hub`, and can reach only `radarr` (`7878`) and `sonarr` (`8989`) internally for Arr index reconciliation and queue cleanup. Settings kept in the apps' own databases must use service names.
- Mosquitto accepts the hub, the LAN and Tailscale.
- Roll out for the first time one namespace at a time, checking each: `data`, `auth`, `media`, `automation`, `cloudflared`, then `traefik`.

### Platform (`kubernetes/platform/`)
- **Cloudflared**: Wildcard tunnel `*.nverk.me` → `traefik.traefik.svc.cluster.local:80`, except `frigate.nverk.me`, which goes straight to the Frigate VM (`192.168.1.22:8971`).
- **Traefik**: Ingress controller (rendered with Helm via `kubernetes/scripts/render-traefik.sh` because Kustomize's Helm plugin fails with Helm v4).
- **MetalLB**: L2 pool `192.168.1.40–192.168.1.49` for Traefik LAN access (`192.168.1.40`).
- **Intel GPU Plugin**: Exposes `gpu.intel.com/i915` to Jellyfin for Quick Sync transcoding.

### Data (`namespace: data`)
- **PostgreSQL** (`postgres:17-alpine` `StatefulSet`, `postgres.data.svc.cluster.local:5432`): Shared lightweight database with isolated databases/roles for `hub` and `pocket_id`, tuned for `k3s-server-01` (`shared_buffers=128MB`, `max_wal_size=256MB`, `5Gi` PVC).
- **Logical backups**: `postgres-backup` `CronJob` runs nightly at `02:15` (15 minutes before the `02:30` PBS VM backup) writing compressed `pg_dumpall` dumps with 7-day retention to `postgres-backups-pvc-lp`.

### Auth (`namespace: auth`)
- **Pocket ID** (`auth.nverk.me`, `ghcr.io/pocket-id/pocket-id:v3.5.0`): Self-hosted, passkey-only, invite-only OIDC identity provider backed by the `pocket_id` Postgres database.
- **Family onboarding**: Admin creates users in Pocket ID (`admin` or `family` group) and sends a one-time access/signup link (no SMTP required). Users register a passkey via Face ID / Touch ID.

### Media (`namespace: media`)
Real-Debrid-only streaming pipeline—no local torrenting or NFS:
- **Request → Fetch → Stream**: `Jellyseerr` → `Radarr` / `Sonarr` + `Prowlarr` → `Decypharr` (Real-Debrid FUSE mount at `/mnt/debrid/rd` + symlink tree) → `Jellyfin`.
- All pods run on `k3s-server-01`; consumers mount `/mnt/debrid` read-only with `HostToContainer` propagation so remounts survive Decypharr restarts.

### Automation (`namespace: automation`)
- **Mosquitto**: Authenticated MQTT broker (`mosquitto:1883` in-cluster, `NodePort 31883` at `192.168.1.21:31883` for Frigate and the bridges). `frigate`, `hub`, `gate_bridge` and `ble_bridge` each have their own login, and topic ACLs limit them to the topics they use. A hub plugin that needs a new topic has to get it in the ACL in `mosquitto/deployment.yaml`.
- **`homelab-hub`** (`apps/hub`): Node 24 + TypeScript + Hono API (`ghcr.io/nverkhachoyan/homelab-hub`, auto-built via `.github/workflows/build-hub.yml` and pinned by digest in `kubernetes/workloads/automation/hub/deployment.yaml`):
  - A small core loads plugins from `apps/hub/plugins/`. `kubernetes/workloads/automation/hub/hub.yaml` lists the enabled plugins and their settings; secrets come from `automation-secrets`. See `apps/hub/README.md`.
  - The dashboard is a universal Expo app (`apps/hub/client`, with each plugin's cards in `ui.tsx`). The image build exports it with `expo export --platform web` to `dist/web`, which Hono serves; the runtime image holds only the server's own dependencies.
  - iOS and Android builds of the same app come from EAS (`apps/hub/client/eas.json`: `development`, `preview`, `production`). For TestFlight, run `pnpm dlx eas-cli build --profile production --platform ios --auto-submit` in `apps/hub/client`.
  - Devices register Expo push tokens at `/api/devices/push-token`, kept in Postgres (`device_push_tokens`) and removed with their session or user. Each device's notification credential reads preview images and may snooze or dismiss its user's alerts, and nothing else. Through `exp.host`, new alerts go to admins, and doorbell and person events to users who may view `frigate`. The gate lock only writes to the activity list. Everyone turns off what they do not want in the app.
  - Passes WebRTC offers on to Frigate's go2rtc at `/api/plugins/frigate/cameras/<name>/webrtc` for users who may view `frigate`, and refuses offers that could send sound. Two-way talk goes through `…/<name>/talk`, for the same users. Both need the plugin's `url` setting.
  - Both `hub.nverk.me` and `notify.nverk.me` route to `homelab-hub` (dashboard, `/api/status`, `/api/plugins/<id>/…`, `/speak`, `/announce`, `/mcp`).
  - Uses `alexa-remote2` with a persisted cookie (`alexa-auth` in Postgres `kv_store`) for Echo TTS/announcements.
  - Subscribes to `frigate/events` on Mosquitto to announce front doorbell rings on the Echo, and keeps the latest `frigate/+/+/snapshot` images in memory for the dashboard.
  - Controls the Honeywell thermostat over HomeKit and sends the attic diffuser a scent burst when heating or cooling starts. The cooldown starts only after the bridge confirms the burst.
  - Records every thermostat mode, target and on/off change, and whether the hub requested it, in Postgres (`thermostat_events`).
  - Reads internet, traffic and device-count stats from the Dream Router's local API (`UNIFI_API_KEY`); it never changes router settings.
  - Reads the SunPower PVS6 (`192.168.1.235`) and Enphase IQ Gateway (`192.168.1.204`) solar monitors every 5 minutes and persists daily totals and 5-minute samples in Postgres (`solar_days`, `solar_samples`). Both gateways have fixed IPs in UniFi.
  - Shows backup status with a token that can only list backups, and warns when a VM has had no backup for 36 hours.
  - Monitors the 5-node Proxmox VE cluster (`hub@pve!hub`, read-only `PVEAuditor`), the in-cluster k3s node/pods/disks (read-only `hub-reader` ServiceAccount), the `zeus` NUT UPS (`cyberpower`), and the media pipeline (Jellyfin, Real-Debrid, Jellyseerr, Radarr, Sonarr, and Decypharr's `/mnt/debrid/rd` mount).
  - Trusts only the certificates in `kubernetes/workloads/automation/hub/device-certs.pem` for the router, PVS6, Enphase IQ Gateway, backup server, Proxmox VE cluster CA, and Frigate. Update that file when one of them changes.
  - Controls the blinds and bed light through the Matter server on `matter-pi`, without Alexa or the internet.
- **`matter-pi`** (`192.168.1.16`, Raspberry Pi 4): Runs the Matter server outside the cluster, set up by `ansible/matter.yml`.
  - The server has no login, so its firewall accepts port 5580 only from `k3s-server-01`. Every pod there shares that address, so network policies keep the `data`, `auth` and `media` pods from reaching it.
  - Thread devices still connect through the Echo's Thread radio, so the Echo must stay on until the Pi has its own.
- **`gate-lock`** (`apps/hub/plugins/gate-lock/bridge`, on `matter-pi`): Locks and unlocks the TTLock gate lock over Bluetooth, through an ESP32 near the gate (`192.168.1.17`), without TTLock's cloud. Set up by `ansible/gate_lock.yml`.
  - Topics: `gate-lock/command`, `gate-lock/result`, `gate-lock/state` (retained) and `gate-lock/bridge` (retained `online`/`offline`).
  - Commands are signed with `GATE_LOCK_SECRET`, work once and expire within a minute, because other devices share the broker. The bridge signs its state and results with the same secret, and the hub ignores anything else.
  - MQTT login: `gate_bridge`.
  - The lock's key is only on the Pi. The hub never has it.
- **`ble-bridge`** (`apps/hub/plugins/vangogh-diffuser/bridge`): Runs outside the cluster, on one machine within Bluetooth range of the diffuser.
  - Topics: `diffuser/vangogh/cmd` (commands), `diffuser/vangogh/state` (retained state and last command result), `diffuser/vangogh/bridge` (retained `online`/`offline`, set to `offline` by the broker if the bridge disappears). Retained commands are ignored.
  - MQTT login: `ble_bridge`.
  - Bursts are saved to disk, so a restart still turns the diffuser off on time; a failed auto-off is retried until it works.
  - `hal9000`: `apps/hub/plugins/vangogh-diffuser/bridge/scripts/install-user-service.sh` installs or updates a systemd user service. It runs only while that user is logged in.
  - `athena`: the `ble_bridge` Ansible role, once an antenna reaches the attic. Stop the `hal9000` service first; two bridges would both act on every command.

## Storage (`k3s-server-01`)

- **32 GB root disk (`/`)**: OS and k3s `local-path-wffc` PVCs for app configs (`jellyfin`, `jellyseerr`, `radarr`, `sonarr`, `prowlarr`, `decypharr`, `hub`, `mosquitto`, `postgres`, `pocket-id`).
- **100 GB data disk (`/mnt/longhorn/`)**: Shared local symlink tree (`/mnt/longhorn/media`, mounted at `/data`), Decypharr read cache (`/mnt/longhorn/decypharr-cache`, 40 GB cap), and Jellyfin transcode cache (`/mnt/longhorn/jellyfin-cache`).

## Backups

Proxmox Backup Server runs on `athena` (`https://192.168.1.13:8007`) with a 110 GB volume, set up by `ansible/backups.yml`:
- `k3s-server-01`, `akademos` and `frigate` are backed up nightly at 02:30; Frigate's recordings disk is excluded.
- The Matter server's pairing keys are copied from `matter-pi` nightly at 02:00 as `host/matter-pi`. Without them every Matter device has to be paired again.
- Keeps 7 daily, 4 weekly and 3 monthly backups. Backups are verified every Sunday.
- The datastore and the Postgres dumps are copied, encrypted, to S3 daily at 06:30 (`ansible/offsite_backup.yml`).
- To restore, open `athena-backups` in the Proxmox UI, pick a backup and choose Restore (whole VM) or File Restore.

## Endpoints

| Hostname / Address | Target | Notes |
|---|---|---|
| `tv.nverk.me`, `jellyfin.nverk.me` | Jellyfin | Shared externally; Quick Sync transcoding |
| `requests.nverk.me`, `jellyseerr.nverk.me` | Jellyseerr | Media requests |
| `radarr.nverk.me`, `sonarr.nverk.me`, `prowlarr.nverk.me` | `*arr` stack | Media management |
| `notify.nverk.me`, `hub.nverk.me` | `homelab-hub` | Pocket ID OIDC passkey login + Postgres sliding sessions (`HttpOnly` cookie for web, `Bearer` session via `/api/auth/exchange` for the Expo mobile app), plus scoped Bearer token (`NOTIFY_API_TOKEN`: `notify`, `mcp`, `read`), except `/healthz`, `/readyz`, sign-in routes under `/api/auth/`, and the sign-in page |
| `auth.nverk.me` | `pocket-id` | Passkey-only, invite-only OIDC identity provider backed by PostgreSQL |
| `frigate.nverk.me` | Frigate VM (`192.168.1.22:8971`) | Cloudflare Tunnel + Access Service Token (`Service Auth`) for Fregata iOS app; TCP/UDP `8555` forwarded on Dream Router 7 for remote WebRTC + two-way doorbell talk |
| `192.168.1.21:31883` (LAN) | Mosquitto | MQTT for Frigate and the Bluetooth bridges |
| `kubectl -n media port-forward svc/decypharr 8282:8282` | Decypharr | Cluster-internal UI |
