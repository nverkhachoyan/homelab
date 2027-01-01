#!/usr/bin/env bash
set -euo pipefail

if ! command -v kubectl >/dev/null 2>&1; then
  echo "kubectl is not installed or not in PATH" >&2
  exit 1
fi

env_file="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/.env"
if [[ -z "${CLOUDFLARE_TUNNEL_TOKEN:-}" && -f "$env_file" ]]; then
  set -a
  # shellcheck source=/dev/null
  source "$env_file"
  set +a
fi

require_env() {
  local env_name="$1"

  if [[ -z "${!env_name:-}" ]]; then
    echo "Missing required environment variable: ${env_name}" >&2
    exit 1
  fi
}

apply_secret() {
  local namespace="$1"
  local name="$2"
  shift 2

  kubectl -n "$namespace" create secret generic "$name" "$@" \
    --dry-run=client \
    -o yaml \
    | kubectl apply -f -
}

require_env CLOUDFLARE_TUNNEL_TOKEN
require_env REALDEBRID_API_TOKEN
require_env JELLYFIN_KEY
require_env JELLYSEERR_KEY
require_env RADARR_KEY
require_env SONARR_KEY
require_env NOTION_API_TOKEN
require_env NOTIFY_API_TOKEN
require_env MQTT_FRIGATE_PASSWORD
require_env MQTT_HUB_PASSWORD
require_env MQTT_GATE_BRIDGE_PASSWORD
require_env MQTT_BLE_BRIDGE_PASSWORD
require_env FRIGATE_PASSWORD
require_env UNIFI_API_KEY
require_env SOLAR_PASSWORD
require_env ENPHASE_TOKEN
require_env BACKUP_TOKEN
require_env PVE_HUB_TOKEN
require_env GATE_LOCK_SECRET
require_env POSTGRES_PASSWORD
require_env HUB_DB_PASSWORD
require_env POCKET_ID_DB_PASSWORD
require_env POCKET_ID_ENCRYPTION_KEY

kubectl create namespace auth --dry-run=client -o yaml | kubectl apply -f -
kubectl create namespace automation --dry-run=client -o yaml | kubectl apply -f -
kubectl create namespace cloudflared --dry-run=client -o yaml | kubectl apply -f -
kubectl create namespace data --dry-run=client -o yaml | kubectl apply -f -
kubectl create namespace media --dry-run=client -o yaml | kubectl apply -f -

HUB_DB_URL="postgres://hub:${HUB_DB_PASSWORD}@postgres.data.svc.cluster.local:5432/hub?sslmode=disable"
POCKET_ID_DB_URL="postgres://pocket_id:${POCKET_ID_DB_PASSWORD}@postgres.data.svc.cluster.local:5432/pocket_id?sslmode=disable"

apply_secret data postgres-secrets \
  --from-file=postgres_password=<(printf '%s' "$POSTGRES_PASSWORD") \
  --from-file=hub_db_password=<(printf '%s' "$HUB_DB_PASSWORD") \
  --from-file=pocket_id_db_password=<(printf '%s' "$POCKET_ID_DB_PASSWORD")

apply_secret auth auth-secrets \
  --from-file=pocket_id_db_url=<(printf '%s' "$POCKET_ID_DB_URL") \
  --from-file=pocket_id_encryption_key=<(printf '%s' "$POCKET_ID_ENCRYPTION_KEY")

apply_secret cloudflared homelab-secrets \
  --from-file=cloudflare_tunnel_token=<(printf '%s' "$CLOUDFLARE_TUNNEL_TOKEN")

apply_secret media realdebrid-secrets \
  --from-file=api_token=<(printf '%s' "$REALDEBRID_API_TOKEN")

apply_secret automation automation-secrets \
  --from-file=mqtt_frigate_password=<(printf '%s' "$MQTT_FRIGATE_PASSWORD") \
  --from-file=mqtt_hub_password=<(printf '%s' "$MQTT_HUB_PASSWORD") \
  --from-file=mqtt_gate_bridge_password=<(printf '%s' "$MQTT_GATE_BRIDGE_PASSWORD") \
  --from-file=mqtt_ble_bridge_password=<(printf '%s' "$MQTT_BLE_BRIDGE_PASSWORD") \
  --from-file=notify_api_token=<(printf '%s' "$NOTIFY_API_TOKEN") \
  --from-file=jellyfin_api_key=<(printf '%s' "$JELLYFIN_KEY") \
  --from-file=jellyseerr_api_key=<(printf '%s' "$JELLYSEERR_KEY") \
  --from-file=radarr_api_key=<(printf '%s' "$RADARR_KEY") \
  --from-file=sonarr_api_key=<(printf '%s' "$SONARR_KEY") \
  --from-file=realdebrid_api_token=<(printf '%s' "$REALDEBRID_API_TOKEN") \
  --from-file=notion_api_token=<(printf '%s' "$NOTION_API_TOKEN") \
  --from-file=unifi_api_key=<(printf '%s' "$UNIFI_API_KEY") \
  --from-file=solar_password=<(printf '%s' "$SOLAR_PASSWORD") \
  --from-file=enphase_token=<(printf '%s' "$ENPHASE_TOKEN") \
  --from-file=backup_token=<(printf '%s' "$BACKUP_TOKEN") \
  --from-file=pve_hub_token=<(printf '%s' "$PVE_HUB_TOKEN") \
  --from-file=gate_lock_secret=<(printf '%s' "$GATE_LOCK_SECRET") \
  --from-file=frigate_password=<(printf '%s' "$FRIGATE_PASSWORD") \
  --from-file=hub_db_url=<(printf '%s' "$HUB_DB_URL") \
  --from-file=hub_oidc_client_id=<(printf '%s' "${HUB_OIDC_CLIENT_ID:-}") \
  --from-file=hub_oidc_client_secret=<(printf '%s' "${HUB_OIDC_CLIENT_SECRET:-}") \
  --from-file=pocket_id_api_key=<(printf '%s' "${POCKET_ID_API_KEY:-}")

if [[ -z "${HUB_OIDC_CLIENT_ID:-}" || -z "${HUB_OIDC_CLIENT_SECRET:-}" ]]; then
  echo "Note: HUB_OIDC_CLIENT_ID / HUB_OIDC_CLIENT_SECRET are not set yet. Bootstrap Pocket ID at https://auth.nverk.me, register the hub OIDC client, set both in kubernetes/.env, and re-run this script before rolling out hub."
fi

echo "Secrets applied."
