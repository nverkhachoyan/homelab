# Gate lock

Locks and unlocks a TTLock lock over Bluetooth, without TTLock's servers.

```
hub  →  MQTT  →  bridge (a machine near the lock)  →  Bluetooth  →  lock
```

## Who can do what

| Action | Needs |
|---|---|
| See the status | View access. Members have none until an admin grants it |
| Lock | Control access |
| Unlock | A signed-in admin and the unlock passcode |

- The hub checks the passcode. Five wrong ones pause unlocking for 15 minutes.
- The phone app can keep the passcode behind Face ID or a fingerprint. Browsers ask for it every time.
- Every unlock is recorded in the activity list and sent to the phones of users who may view the
  lock, also during quiet hours.
- AI agents and voice assistants have no access.

## Settings

```yaml
gate-lock:
  name: Gate
  secret: ${GATE_LOCK_SECRET}      # at least 32 characters, the same as the bridge's
  passcode: ${GATE_LOCK_PASSCODE}  # 6 to 12 digits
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

`bridge/` runs on a machine within Bluetooth range, set up by `proxmox/ansible/gate_lock.yml`.

- Connecting takes a few seconds, so the card asks for it when it opens. The connection then stays
  open for 30 seconds. Phones cannot connect to the lock during that time.
- It reads the lock every 30 minutes, and every 2 seconds while connected.
- An unlock without an answer is never repeated. The card says to check the lock.
- Commands work once and expire after 45 seconds, so the clocks of the hub and the bridge must agree.

Run its tests in `bridge/` with `uv run --frozen python -m unittest`.
