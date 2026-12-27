#!/usr/bin/env bash
set -euo pipefail

if ! command -v kubectl >/dev/null 2>&1; then
  echo "kubectl is not installed or not in PATH" >&2
  exit 1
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
require_env UNIFI_API_KEY
require_env SOLAR_PASSWORD
require_env ENPHASE_TOKEN
require_env BACKUP_TOKEN
require_env PVE_HUB_TOKEN
require_env NTFY_TOKEN
require_env NTFY_ADMIN_HASH

kubectl create namespace automation --dry-run=client -o yaml | kubectl apply -f -
kubectl create namespace cloudflared --dry-run=client -o yaml | kubectl apply -f -
kubectl create namespace media --dry-run=client -o yaml | kubectl apply -f -

apply_secret cloudflared homelab-secrets \
  --from-file=cloudflare_tunnel_token=<(printf '%s' "$CLOUDFLARE_TUNNEL_TOKEN")

apply_secret media realdebrid-secrets \
  --from-file=api_token=<(printf '%s' "$REALDEBRID_API_TOKEN")

apply_secret automation automation-secrets \
  --from-file=mqtt_frigate_password=<(printf '%s' "$MQTT_FRIGATE_PASSWORD") \
  --from-file=mqtt_hub_password=<(printf '%s' "$MQTT_HUB_PASSWORD") \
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
  --from-file=ntfy_token=<(printf '%s' "$NTFY_TOKEN") \
  --from-file=ntfy_auth_users=<(printf 'admin:%s:admin' "$NTFY_ADMIN_HASH") \
  --from-file=ntfy_auth_tokens=<(printf 'admin:%s:hub' "$NTFY_TOKEN")

echo "Secrets applied."
