"""Relays signed commands from the hub (MQTT) to a TTLock lock (Bluetooth).

The Bluetooth is this machine's own, or that of an ESP32 near the lock (see ../relay).
"""

import asyncio
import hashlib
import hmac
import json
import logging
import os
import signal
import time
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager, nullcontext
from dataclasses import asdict, dataclass
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import urlsplit

import aiomqtt
import bleak
import habluetooth
import ttlock_ble.ble.transport as transport
from bleak_esphome import APIConnectionManager
from ttlock_ble import TTLockClient, VirtualKey

COMMAND_TOPIC = "gate-lock/command"
RESULT_TOPIC = "gate-lock/result"
STATE_TOPIC = "gate-lock/state"
BRIDGE_TOPIC = "gate-lock/bridge"

# What the hub checks the signature of, in this order.
SIGNED_FIELDS = {
    STATE_TOPIC: ("state", ("reachable", "locked", "batteryPercent", "checkedAt")),
    RESULT_TOPIC: ("result", ("id", "ok", "error", "uncertain")),
}

ACTIONS = {"lock", "unlock", "refresh"}
MAX_LIFETIME_S = 60
REFRESH_EVERY_S = 30 * 60
# Staying connected makes the next command quick, but drains the lock and keeps phones out.
STAY_CONNECTED_S = 30
WATCH_EVERY_S = 2
CONNECT_TIMEOUT_S = 25
# An attempt through the relay sometimes gets stuck, while the next one works at once.
RELAY_CONNECT_TIMEOUT_S = 10
# It serves one program at a time. If another takes over, it goes silent without disconnecting.
RELAY_SILENT_S = 30
RELAY_CHECK_EVERY_S = 5
ANSWER_TIMEOUT_S = 8

log = logging.getLogger("gate-lock")


def _connect_once(timeout: float):
    """Replaces the library's connector, whose short attempts fail on this lock."""

    async def connect(_cls, device, _name, disconnected_callback=None, **_options):
        client = bleak.BleakClient(
            device, disconnected_callback=disconnected_callback, timeout=timeout
        )
        await client.connect()
        return client

    return connect


transport.establish_connection = _connect_once(CONNECT_TIMEOUT_S)


class RejectedError(Exception):
    """The command is not authentic, or not current."""


class LockError(Exception):
    def __init__(self, message: str, *, uncertain: bool = False) -> None:
        super().__init__(message)
        # The command may have reached the lock.
        self.uncertain = uncertain


@dataclass(frozen=True)
class Command:
    id: str
    action: str
    expires_at: float

    def seconds_left(self) -> float:
        return self.expires_at - time.time()


class Verifier:
    """Accepts each command signed by the hub once, until it expires. See signing.ts."""

    def __init__(self, secret: str) -> None:
        if len(secret) < 32:
            raise ValueError("GATE_LOCK_SECRET must have at least 32 characters")
        self._secret = secret.encode()
        self._seen: dict[str, float] = {}

    def verify(self, payload: bytes) -> Command:
        try:
            data = json.loads(payload)
            command_id, action, expires_ms = data["id"], data["action"], data["expiresAt"]
            signature = data["signature"]
        except (ValueError, KeyError, TypeError) as err:
            raise RejectedError("it is not a command") from err
        if not (
            isinstance(command_id, str)
            and isinstance(action, str)
            and isinstance(signature, str)
            and type(expires_ms) is int
            and action in ACTIONS
        ):
            raise RejectedError("it is not a command")
        text = f"{command_id}.{action}.{expires_ms}".encode()
        expected = hmac.new(self._secret, text, hashlib.sha256).hexdigest()
        if not hmac.compare_digest(expected.encode(), signature.encode()):
            raise RejectedError("the signature is wrong")
        now = time.time()
        expires_at = expires_ms / 1000
        if expires_at <= now:
            raise RejectedError("it has expired")
        if expires_at > now + MAX_LIFETIME_S:
            raise RejectedError("it expires too late, check both clocks")
        self._seen = {key: end for key, end in self._seen.items() if end > now}
        if command_id in self._seen:
            raise RejectedError("it was already used")
        self._seen[command_id] = expires_at
        return Command(command_id, action, expires_at)


def sign_report(secret: str, topic: str, report: dict[str, object]) -> dict[str, object]:
    """Proves to the hub that a report is the bridge's own. See signing.ts."""
    kind, fields = SIGNED_FIELDS[topic]
    values = [report.get(field) for field in fields]
    text = f"{kind}:{json.dumps(values, separators=(',', ':'), ensure_ascii=False)}"
    return report | {"sig": hmac.new(secret.encode(), text.encode(), hashlib.sha256).hexdigest()}


@dataclass
class State:
    """The JSON names match LockState in types.ts."""

    reachable: bool | None = None
    locked: bool | None = None
    batteryPercent: int | None = None  # noqa: N815
    checkedAt: str | None = None  # noqa: N815


class Lock:
    """One lock and the Bluetooth connection to it."""

    def __init__(
        self,
        key: VirtualKey,
        on_change: Callable[[State], None],
        create_client: Callable[..., TTLockClient] = TTLockClient,
    ) -> None:
        self.state = State()
        self._key = key
        self._on_change = on_change
        self._create_client = create_client
        self._client: TTLockClient | None = None

    @property
    def connected(self) -> bool:
        return self._client is not None and self._client.is_connected

    async def run(self, command: Command) -> None:
        try:
            await asyncio.wait_for(self._ensure_connected(), command.seconds_left())
        except Exception as err:
            await self.disconnect()
            self._update(reachable=False)
            log.warning("could not connect: %s: %s", type(err).__name__, err)
            raise LockError("The lock is out of reach or has no power") from err
        if command.action == "refresh":
            return
        if command.seconds_left() <= 0:
            raise LockError("Connecting took too long, so nothing was sent")
        assert self._client is not None
        send = self._client.unlock if command.action == "unlock" else self._client.lock
        try:
            # Never repeated: the lock may have acted even if its answer got lost.
            await asyncio.wait_for(send(), ANSWER_TIMEOUT_S)
        except Exception as err:
            await self.disconnect()
            # The last reading is from before the command, so it no longer says anything.
            self._update(locked=None)
            log.warning("%s failed: %s: %s", command.action, type(err).__name__, err)
            raise LockError("The lock did not confirm. Check it", uncertain=True) from err
        self._update(reachable=True, locked=command.action == "lock")

    async def watch(self) -> None:
        """Reads the lock again while connected, to notice when it locks itself."""
        try:
            await self._read()
        except Exception as err:
            log.info("connection lost: %s", type(err).__name__)
            await self.disconnect()

    async def disconnect(self) -> None:
        client, self._client = self._client, None
        if client is None:
            return
        try:
            await asyncio.wait_for(client.disconnect(), ANSWER_TIMEOUT_S)
        except Exception as err:
            log.warning("disconnecting failed: %s", type(err).__name__)

    async def _ensure_connected(self) -> None:
        if self.connected:
            try:
                await self._read()
                return
            except Exception:
                log.info("the open connection no longer works")
        await self.disconnect()
        while True:
            device = await self._find()
            client = self._create_client(self._key, device=device, keep_alive_after_command=0)
            self._client = client
            try:
                await client.connect()
                await self._read()
                return
            except Exception as err:
                log.info("connecting failed, trying again: %s: %s", type(err).__name__, err)
                await self.disconnect()
                await asyncio.sleep(0.5)

    async def _find(self):
        """Waits for the lock's signal. Scanning ends first, as it slows down connecting."""
        found = asyncio.get_running_loop().create_future()

        def on_signal(device, _advertisement) -> None:
            if device.address.upper() == self._key.lockMac.upper() and not found.done():
                found.set_result(device)

        async with bleak.BleakScanner(
            detection_callback=on_signal, bluez={"filters": {"DuplicateData": True}}
        ):
            return await found

    async def _read(self) -> None:
        assert self._client is not None
        state, battery = await asyncio.wait_for(self._client.query_state(), ANSWER_TIMEOUT_S)
        locked = None if state is None else state.name == "LOCKED"
        self._update(reachable=True, locked=locked, batteryPercent=battery)

    def _update(self, **changes) -> None:
        before = asdict(self.state)
        after = before | changes
        if changes.get("reachable"):
            after["checkedAt"] = datetime.now(UTC).isoformat(timespec="milliseconds")
        self.state = State(**after)
        if {**before, "checkedAt": None} != {**after, "checkedAt": None}:
            self._on_change(self.state)


class Bridge:
    """Runs one command at a time, and checks on the lock now and then."""

    def __init__(self, lock: Lock, publish: Callable[..., None]) -> None:
        self._lock = lock
        self._publish = publish
        self._commands: asyncio.Queue[Command] = asyncio.Queue()
        self._check: asyncio.Task[None] | None = None
        self._next_check = time.monotonic()

    def submit(self, command: Command) -> None:
        self._commands.put_nowait(command)
        # Someone is waiting for this one, so it goes before a regular check.
        if self._check:
            self._check.cancel()

    async def run(self) -> None:
        idle_since = time.monotonic()
        while True:
            # Waiting for no time at all would miss a command that is already there.
            if not self._commands.empty():
                await self._answer(self._commands.get_nowait())
                idle_since = time.monotonic()
                continue
            wait = WATCH_EVERY_S if self._lock.connected else self._next_check - time.monotonic()
            try:
                command = await asyncio.wait_for(self._commands.get(), max(wait, 0))
            except TimeoutError:
                if not self._lock.connected:
                    self._next_check = time.monotonic() + REFRESH_EVERY_S
                    await self._check_lock()
                elif time.monotonic() - idle_since > STAY_CONNECTED_S:
                    await self._lock.disconnect()
                    self._publish_state()
                else:
                    await self._lock.watch()
                continue
            await self._answer(command)
            idle_since = time.monotonic()

    async def _check_lock(self) -> None:
        self._check = asyncio.create_task(self._lock.run(Command("", "refresh", time.time() + 45)))
        try:
            await self._check
        except asyncio.CancelledError:
            if not self._check.cancelled():
                raise
            return
        except LockError as err:
            log.info("the regular check failed: %s", err)
        finally:
            self._check = None
        await self._lock.disconnect()
        self._publish_state()

    async def _answer(self, command: Command) -> None:
        log.info("running %s", command.action)
        result: dict[str, object] = {"id": command.id, "ok": True}
        try:
            await self._lock.run(command)
        except LockError as err:
            result = {
                "id": command.id,
                "ok": False,
                "error": str(err),
                "uncertain": err.uncertain,
            }
            if err.uncertain:
                # Reading the lock does not move it, and tells what really happened.
                self._next_check = time.monotonic()
        self._publish_state()
        self._publish(RESULT_TOPIC, result)
        log.info("%s %s", command.action, "done" if result["ok"] else "failed")

    def _publish_state(self) -> None:
        self._publish(STATE_TOPIC, asdict(self._lock.state), retain=True)


@asynccontextmanager
async def bluetooth_relay(host: str, key: str) -> AsyncIterator[None]:
    """Makes bleak use an ESP32's Bluetooth. Reconnects to it whenever it goes away."""
    manager = habluetooth.BluetoothManager()
    # Replaces bleak.BleakClient and bleak.BleakScanner.
    await manager.async_setup()
    transport.establish_connection = _connect_once(RELAY_CONNECT_TIMEOUT_S)

    def is_silent() -> bool:
        scanners = manager.async_current_scanners()
        return any(item.time_since_last_detection() > RELAY_SILENT_S for item in scanners)

    async def stay_connected() -> None:
        while True:
            connection = APIConnectionManager({"address": host, "noise_psk": key})
            try:
                await connection.start()
                log.info("connected to the relay")
                while not is_silent():
                    await asyncio.sleep(RELAY_CHECK_EVERY_S)
                log.warning("the relay went silent, connecting again")
            finally:
                try:
                    await connection.stop()
                except Exception as err:
                    log.warning("disconnecting from the relay failed: %s", type(err).__name__)

    task = asyncio.create_task(stay_connected())
    try:
        yield
    finally:
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)
        manager.async_stop()


def load_key(file: Path) -> VirtualKey:
    keys = json.loads(file.read_text())
    if len(keys) != 1:
        raise ValueError(f"The key file must hold exactly one lock, not {len(keys)}")
    return VirtualKey.from_dict(keys[0])


async def serve() -> None:
    secret = os.environ["GATE_LOCK_SECRET"]
    verifier = Verifier(secret)
    key = load_key(Path(os.environ["CREDENTIALS_DIRECTORY"]) / "key")
    url = urlsplit(os.environ["MQTT_URL"])
    outbox: asyncio.Queue[tuple[str, str, bool]] = asyncio.Queue(maxsize=100)

    def publish(topic: str, report: dict[str, object], *, retain: bool = False) -> None:
        if outbox.full():
            outbox.get_nowait()
        outbox.put_nowait((topic, json.dumps(sign_report(secret, topic, report)), retain))

    lock = Lock(key, lambda state: publish(STATE_TOPIC, asdict(state), retain=True))
    bridge = Bridge(lock, publish)

    async def stay_online() -> None:
        while True:
            try:
                async with aiomqtt.Client(
                    url.hostname or "",
                    url.port or 1883,
                    username=os.environ.get("MQTT_USERNAME", "gate_bridge"),
                    password=os.environ["MQTT_PASSWORD"],
                    identifier="gate-lock-bridge",
                    will=aiomqtt.Will(BRIDGE_TOPIC, "offline", qos=1, retain=True),
                ) as client:
                    await client.subscribe(COMMAND_TOPIC, qos=1)
                    await client.publish(BRIDGE_TOPIC, "online", qos=1, retain=True)
                    # The broker may have restarted and lost it.
                    publish(STATE_TOPIC, asdict(lock.state), retain=True)
                    log.info("connected to MQTT")
                    try:
                        async with asyncio.TaskGroup() as tasks:
                            tasks.create_task(send(client))
                            tasks.create_task(receive(client))
                    finally:
                        # A clean disconnect does not trigger the will.
                        await client.publish(BRIDGE_TOPIC, "offline", qos=1, retain=True, timeout=3)
            except* aiomqtt.MqttError as err:
                log.warning("MQTT failed, trying again: %s", err.exceptions[0])
            await asyncio.sleep(5)

    async def send(client: aiomqtt.Client) -> None:
        while True:
            topic, payload, retain = await outbox.get()
            await client.publish(topic, payload, qos=1, retain=retain)

    async def receive(client: aiomqtt.Client) -> None:
        async for message in client.messages:
            if message.retain:
                log.warning("ignored a retained command")
                continue
            try:
                payload = message.payload if isinstance(message.payload, bytes) else b""
                bridge.submit(verifier.verify(payload))
            except RejectedError as err:
                log.warning("ignored a command: %s", err)

    host = os.environ.get("GATE_LOCK_RELAY")
    bluetooth = bluetooth_relay(host, os.environ["GATE_LOCK_RELAY_KEY"]) if host else nullcontext()
    async with bluetooth:
        try:
            async with asyncio.TaskGroup() as tasks:
                tasks.create_task(stay_online())
                tasks.create_task(bridge.run())
        finally:
            await lock.disconnect()


async def main() -> None:
    task = asyncio.create_task(serve())
    for name in (signal.SIGTERM, signal.SIGINT):
        asyncio.get_running_loop().add_signal_handler(name, task.cancel)
    try:
        await task
    except asyncio.CancelledError:
        log.info("stopped")


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    # It logs what the lock answers.
    logging.getLogger("ttlock_ble").setLevel(logging.WARNING)
    # It warns about _connect_once, and about features that the relay does not need.
    logging.getLogger("habluetooth").setLevel(logging.ERROR)
    asyncio.run(main())
