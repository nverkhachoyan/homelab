# Gate lock

Locks and unlocks a TTLock lock over Bluetooth, without TTLock's servers.

```
hub  →  MQTT  →  bridge (Raspberry Pi)  →  WiFi  →  relay (ESP32 near the lock)  →  Bluetooth  →  lock
```

## Who can do what

| Action | Needs |
|---|---|
| See the status | View access. Members have none until an admin grants it |
| Lock | Control access |
| Unlock | Control access and a signed-in person. API tokens cannot |

- There is no other check, so anyone holding an unlocked device that is signed in with
  control access can unlock.
- Access is set on the Admin page, for all members at once.
- Every unlock is recorded in the activity list and sent to the phones of users who may view the
  lock, also during quiet hours.
- AI agents and voice assistants have no access.

## Settings

```yaml
gate-lock:
  name: Gate
  secret: ${GATE_LOCK_SECRET}  # at least 32 characters, the same as the bridge's
```

## Get the lock's key

The bridge needs the key that the TTLock app uses. [`ttlock-ble`](https://pypi.org/project/ttlock-ble/),
which is not made by TTLock, downloads it once:

```sh
export TTLOCK_EMAIL=... TTLOCK_PASSWORD=...
uvx --python 3.14 --from ttlock-ble ttlock sync     # TTLock emails a code the first time
uvx --python 3.14 --from ttlock-ble ttlock verify 123456 && uvx --python 3.14 --from ttlock-ble ttlock sync
```

This writes every lock on the account to `~/.ttlock/keys.json`. Keep only the one to control and save
it on one line as `GATE_LOCK_KEY` in `.env`, in single quotes and still as a list: `'[{...}]'`.

Anyone with the key and within Bluetooth range can open the lock. Changing the TTLock password does
not replace it. Resetting and pairing the lock again does.

## Bridge

`bridge/` is set up by `proxmox/ansible/gate_lock.yml`. It reaches the lock through the relay, or with
its own Bluetooth if it has no relay address and is close enough.

- Connecting takes a few seconds, so the card asks for it when it opens. The connection then stays
  open for 30 seconds. Phones cannot connect to the lock during that time.
- It reads the lock every 30 minutes, and every 2 seconds while connected.
- An unlock without an answer is never repeated. The card says to check the lock.
- Commands work once and expire after 45 seconds, so the clocks of the hub and the bridge must agree.

Run its tests in `bridge/` with `uv run --frozen python -m unittest`.

## Relay

`relay/gate-relay.yaml` is [ESPHome](https://esphome.io) firmware for an ESP32 that lends its Bluetooth
to the bridge over WiFi (2.4 GHz). It is encrypted and never sees the lock's key. The board is a
Freenove ESP32-WROVER.

With `WIFI_SSID`, `WIFI_PASSWORD` and `GATE_RELAY_KEY` in the environment, run in `relay/`:

```sh
esphome run gate-relay.yaml --device /dev/ttyUSB0    # the first time, over USB
esphome run gate-relay.yaml --device 192.168.1.17    # later, over WiFi
esphome logs gate-relay.yaml --device 192.168.1.17   # also shows the WiFi signal every minute
```

- The lock calls out about every 4 seconds to save its batteries, so the first connection usually takes
  1 to 9 seconds, and now and then up to 30. Commands then take about half a second.
- The blue light blinks while WiFi or the bridge is missing.
- It restarts itself after 15 minutes without the bridge.
- It serves one Bluetooth client at a time, and the newest wins. If another program takes over, the bridge
  reconnects within about 40 seconds.
