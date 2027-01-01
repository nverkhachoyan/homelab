# HomeKit thermostat

Talks to the thermostat directly over your network. It works with any thermostat that uses the
standard HomeKit thermostat service, but has only been used with a Honeywell T5/T6.

## Pair

The thermostat must not be paired with Apple Home, because HomeKit devices accept one owner.

1. Put the thermostat in HomeKit pairing mode and note its 8-digit code.
2. Find its address, port and device ID, for example with `avahi-browse -rt _hap._tcp` (the ID is the
   `id=` value).
3. Pair, and save the result outside the repository, readable only by you:

```sh
umask 077
node -e '
const { HttpClient } = require("hap-controller");
const [deviceId, host, port, code] = process.argv.slice(1);
const client = new HttpClient(deviceId, host, Number(port));
client.pairSetup(code).then(() => console.log(JSON.stringify(client.getLongTermData())));
' AA:BB:CC:DD:EE:FF 192.168.1.50 80 123-45-678 > /tmp/thermostat-pairing.json
```

4. Store it in the hub's database, then restart the hub:

```sh
psql "$HUB_DB_URL" -v pairing="$(cat /tmp/thermostat-pairing.json)" <<'SQL'
INSERT INTO kv_store (key, value) VALUES ('homekit-thermostat-pairing', :'pairing')
ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = now();
SQL
```

Then delete the file, or keep it somewhere private: it controls the thermostat.

```sh
rm /tmp/thermostat-pairing.json
```
