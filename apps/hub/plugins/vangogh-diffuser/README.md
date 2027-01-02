# Vangogh diffuser

Controls a Vangogh Bluetooth scent diffuser over MQTT through a small bridge running on a machine
within Bluetooth range. Also triggers timed scent bursts when the HomeKit thermostat starts heating
or cooling.

```
hub  →  MQTT  →  ble-bridge (Bluetooth host)  →  BLE  →  diffuser
```

## Settings

```yaml
vangogh-diffuser:
  name: Attic Diffuser
```

`mqtt:` must be configured in `hub.yaml`. Automation settings (burst length, cooldown, active
hours, and whether to stop when HVAC stops) are changed in the app and stored in PostgreSQL
`kv_store`.

## Bridge

`bridge/` runs outside the cluster, on a single Linux host near the diffuser (running two bridges at
once causes both to act on every command).

- **MQTT topics:** `diffuser/vangogh/cmd` (commands; retained commands are ignored),
  `diffuser/vangogh/state` (retained state and last command result), and `diffuser/vangogh/bridge`
  (retained `online` / `offline`, set to `offline` by the broker LWT if the bridge disconnects).
- **MQTT login:** `ble_bridge` (matches `MQTT_BLE_BRIDGE_PASSWORD` in `kubernetes/.env` and
  `ansible/.env`).
- **Burst persistence:** active timed bursts are saved to `vangogh-burst.json` under
  `STATE_DIRECTORY` (systemd `StateDirectory=ble-bridge`) so restarts still turn the diffuser off on
  schedule and retry failed auto-offs until acknowledged.

### User service (workstation)

`bridge/scripts/install-user-service.sh` bundles the bridge into `~/.local/share/ble-bridge` and
installs `bridge/systemd/ble-bridge.service` as a systemd user service (which expects Node 24
installed via `mise` at `~/.local/share/mise/installs/node/24/bin/node`).

On the first install, supply `DIFFUSER_MAC` and `MQTT_URL` with `kubectl` access to the cluster so
the script can read `mqtt_ble_bridge_password` from `automation-secrets` and write
`~/.config/ble-bridge.env` (mode `0600`):

```sh
DIFFUSER_MAC=AA:BB:CC:DD:EE:FF MQTT_URL=mqtt://192.168.1.21:31883 \
  apps/hub/plugins/vangogh-diffuser/bridge/scripts/install-user-service.sh
```

Subsequent runs reuse `~/.config/ble-bridge.env` and update the bundle and unit file in place.

### System service (Ansible)

To run the bridge on a Proxmox node instead, stop the workstation user service first and run
`ansible/ble_bridge.yml` (see [ansible/README.md](../../../../ansible/README.md)).

### Bridge tests

Run in `bridge/` with `pnpm test` (or `pnpm -r test` from `apps/hub/`).
