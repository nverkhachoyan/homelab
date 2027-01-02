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
- Access is set on the Settings page, by role (a Pocket ID group, or the default one), and can be
  overridden for one person.
- Every lock and unlock is recorded in the activity list, and so is a command that may have worked, a low
  battery and a bridge that is offline. None of it is sent to phones or shown as a dashboard alert.
- AI agents and voice assistants have no access.

## What the app shows

- "Locked" or "unlocked" only for a reading less than 2 minutes old. An older one says how the gate was.
- After a command without an answer, "may be unlocked" until the lock has been read again, also if the
  hub restarts in between.
- While a command runs, "Unlocking…" with the slider kept at the end, and never "unlocked" before the lock
  has confirmed it.
- Unlocking takes a drag across the whole slider. Screen readers and keyboards get a question instead.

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
it on one line as `GATE_LOCK_KEY` in `ansible/.env`, in single quotes and still as a list: `'[{...}]'`.

Anyone with the key and within Bluetooth range can open the lock. Changing the TTLock password does
not replace it. Resetting and pairing the lock again does.

## Bridge

`bridge/` is set up by `ansible/gate_lock.yml`. It reaches the lock through the relay, or with
its own Bluetooth if it has no relay address and is close enough.

- Connecting takes a few seconds, so opening a page with the gate on it asks for it, if the last reading
  is over 2 minutes old. The connection then stays open for 30 seconds. Phones cannot connect to the
  lock during that time.
- It reads the lock every 30 minutes, and every 2 seconds while connected.
- An unlock without an answer is never repeated. The last reading is dropped, the card says that the gate
  may be unlocked, and the bridge reads the lock again as soon as it can.
- Commands work once and expire after 45 seconds, so the clocks of the hub and the bridge must agree.
- The bridge signs its state and its answers with the same secret. The hub ignores those without a valid
  signature, and readings older than the last one it got.
- It signs in to MQTT as `gate_bridge`, which can only read commands and report back.

Run its tests in `bridge/` with `uv run --frozen python -m unittest`.

## Relay

`relay/gate-relay.yaml` is [ESPHome](https://esphome.io) firmware for an ESP32 that lends its Bluetooth
to the bridge over WiFi (2.4 GHz). It is encrypted and never sees the lock's key. The board is a
Freenove ESP32-WROVER.

With `WIFI_SSID`, `WIFI_PASSWORD` and `GATE_RELAY_KEY` in `relay/.env` (see `relay/.env.example`,
loaded automatically with `direnv`), run in `relay/`:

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
