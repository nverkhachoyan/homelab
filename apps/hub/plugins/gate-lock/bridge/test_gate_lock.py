import asyncio
import json
import time
import unittest
from contextlib import asynccontextmanager
from types import SimpleNamespace
from unittest import mock

import gate_lock
from gate_lock import (
    RESULT_TOPIC,
    STATE_TOPIC,
    Bridge,
    Command,
    Lock,
    LockError,
    RejectedError,
    Verifier,
    sign_report,
)

SECRET = "test-secret-test-secret-test-secret"


def signed(action="unlock", *, command_id="a", seconds=30.0, secret=SECRET, **changes) -> bytes:
    expires = int((time.time() + seconds) * 1000)
    text = f"{command_id}.{action}.{expires}".encode()
    signature = gate_lock.hmac.new(secret.encode(), text, "sha256").hexdigest()
    data = {"id": command_id, "action": action, "expiresAt": expires, "signature": signature}
    return json.dumps(data | changes).encode()


class VerifierTest(unittest.TestCase):
    def test_accepts_a_signed_command_once(self):
        verifier = Verifier(SECRET)
        payload = signed()
        self.assertEqual(verifier.verify(payload).action, "unlock")
        with self.assertRaisesRegex(RejectedError, "already used"):
            verifier.verify(payload)

    def test_agrees_with_the_hub(self):
        # The same command and signature are in signing.test.ts.
        payload = {
            "id": "id-1",
            "action": "unlock",
            "expiresAt": 1_800_000_000_000,
            "signature": "7c46ccfe130d21f81ee1f5c1e356f6ea5796daaa69955222440d182c3b900dac",
        }
        with mock.patch.object(gate_lock.time, "time", return_value=1_799_999_990):
            self.assertEqual(Verifier(SECRET).verify(json.dumps(payload).encode()).id, "id-1")

    def test_refuses_anything_else(self):
        for payload, reason in [
            (signed(secret="x" * 40), "signature"),
            (signed(action="lock").replace(b'"lock"', b'"unlock"'), "signature"),
            (signed(id="b"), "signature"),
            (signed(signature="é"), "signature"),
            (signed(seconds=-1), "expired"),
            (signed(seconds=3600), "too late"),
            (signed(action="reset"), "not a command"),
            (signed(expiresAt="soon"), "not a command"),
            (signed(action=[]), "not a command"),
            (b"unlock", "not a command"),
            (b"[]", "not a command"),
            (b"\xff", "not a command"),
        ]:
            with self.subTest(payload), self.assertRaisesRegex(RejectedError, reason):
                Verifier(SECRET).verify(payload)

    def test_needs_a_long_secret(self):
        with self.assertRaises(ValueError):
            Verifier("short")


class SignReportTest(unittest.TestCase):
    def test_agrees_with_the_hub(self):
        # The same reports and signatures are in signing.test.ts.
        state = gate_lock.State(True, False, 90, "2026-12-31T20:00:00.000+00:00")
        error = "The lock did not confirm. Check it"
        for topic, report, signature in [
            (
                STATE_TOPIC,
                gate_lock.asdict(state),
                "9ada84ae42aad36924639ab865121ca65e9726a39ec653d78cf5290eb9188e98",
            ),
            (
                RESULT_TOPIC,
                {"id": "id-1", "ok": False, "error": error, "uncertain": True},
                "beadc788a391174f0cc0d308d8a02b2828c02f6e8052205376c7552ca8264cc4",
            ),
            (
                RESULT_TOPIC,
                {"id": "id-1", "ok": True},
                "d91d3a9649228f7b6017462fcaf2026e4a21c986b93e5b7afb4ab70be11ff6a5",
            ),
        ]:
            with self.subTest(report):
                self.assertEqual(sign_report(SECRET, topic, report), report | {"sig": signature})

    def test_a_report_is_not_a_command(self):
        report = {"id": "a", "ok": True}
        signature = sign_report(SECRET, RESULT_TOPIC, report)["sig"]
        with self.assertRaisesRegex(RejectedError, "signature"):
            Verifier(SECRET).verify(signed(signature=signature))


class FakeClient:
    def __init__(self, calls, *, connects=True, fails=(), locked=True):
        self.calls, self.connects, self.fails, self.locked = calls, connects, fails, locked
        self.is_connected = False

    async def _call(self, name):
        self.calls.append(name)
        if name in self.fails:
            raise TimeoutError

    async def connect(self):
        await self._call("connect")
        if not self.connects:
            raise OSError
        self.is_connected = True

    async def disconnect(self):
        self.is_connected = False

    async def unlock(self):
        await self._call("unlock")
        self.locked = False

    async def lock(self):
        await self._call("lock")
        self.locked = True

    async def query_state(self):
        return SimpleNamespace(name="LOCKED" if self.locked else "UNLOCKED"), 90


def command(action, seconds=5.0) -> Command:
    return Command("id", action, time.time() + seconds)


class LockTest(unittest.IsolatedAsyncioTestCase):
    def make(self, *clients):
        remaining = list(clients)
        lock = Lock(mock.Mock(lockMac="AA"), mock.Mock(), lambda *_a, **_k: remaining.pop(0))
        lock._find = mock.AsyncMock()
        return lock

    async def test_finds_the_lock_with_the_relays_scanner(self):
        ours = SimpleNamespace(address="aa")

        class Scanner:
            # Like the one that habluetooth puts in place, which ignores positional arguments.
            def __init__(self, *_args, detection_callback=None, **_options):
                self.on_signal = detection_callback

            async def __aenter__(self):
                for device in (SimpleNamespace(address="BB"), ours):
                    if self.on_signal:
                        self.on_signal(device, None)

            async def __aexit__(self, *_error):
                pass

        lock = Lock(mock.Mock(lockMac="AA"), mock.Mock())
        with mock.patch.object(gate_lock.bleak, "BleakScanner", Scanner):
            self.assertIs(await asyncio.wait_for(lock._find(), 1), ours)

    async def test_unlocks_and_notices_that_it_locked_itself(self):
        client = FakeClient([])
        lock = self.make(client)
        await lock.run(command("unlock"))
        self.assertEqual(client.calls, ["connect", "unlock"])
        self.assertIs(lock.state.locked, False)
        self.assertEqual(lock.state.batteryPercent, 90)
        client.locked = True
        await lock.watch()
        self.assertIs(lock.state.locked, True)

    async def test_tries_to_connect_again(self):
        calls = []
        lock = self.make(FakeClient(calls, connects=False), FakeClient(calls))
        await lock.run(command("lock"))
        self.assertEqual(calls, ["connect", "connect", "lock"])

    async def test_uses_the_open_connection(self):
        client = FakeClient([])
        lock = self.make(client)
        await lock.run(command("refresh"))
        await lock.run(command("unlock"))
        self.assertEqual(client.calls, ["connect", "unlock"])

    async def test_never_repeats_an_unlock_without_an_answer(self):
        client = FakeClient([], fails=("unlock",))
        lock = self.make(client)
        with self.assertRaises(LockError) as caught:
            await lock.run(command("unlock"))
        self.assertTrue(caught.exception.uncertain)
        self.assertEqual(client.calls.count("unlock"), 1)

    async def test_forgets_the_position_when_a_command_is_not_confirmed(self):
        for action in ("unlock", "lock"):
            with self.subTest(action):
                lock = self.make(FakeClient([], fails=(action,)), FakeClient([], locked=False))
                await lock.run(command("refresh"))
                self.assertIs(lock.state.locked, True)
                with self.assertRaises(LockError):
                    await lock.run(command(action))
                self.assertIsNone(lock.state.locked)
                await lock.run(command("refresh"))
                self.assertIs(lock.state.locked, False)

    async def test_sends_nothing_when_out_of_reach(self):
        lock = self.make()

        async def never():
            await asyncio.sleep(60)

        lock._find = never
        with self.assertRaises(LockError) as caught:
            await lock.run(command("unlock", seconds=0.05))
        self.assertFalse(caught.exception.uncertain)
        self.assertIs(lock.state.reachable, False)

    async def test_sends_nothing_after_the_command_expired(self):
        client = FakeClient([])
        lock = self.make(client)
        await lock.run(command("refresh"))
        with self.assertRaises(LockError):
            await lock.run(command("unlock", seconds=-1))
        self.assertNotIn("unlock", client.calls)


class RelayTest(unittest.IsolatedAsyncioTestCase):
    async def test_connects_again_when_the_relay_goes_silent(self):
        calls, silent_for, connected = [], [99, 0], asyncio.Event()

        class Connection:
            def __init__(self, config):
                calls.append(config["address"])

            async def start(self):
                calls.append("start")
                if calls.count("start") == 2:
                    connected.set()

            async def stop(self):
                calls.append("stop")

        scanner = mock.Mock(time_since_last_detection=lambda: silent_for.pop(0))
        manager = mock.Mock(async_setup=mock.AsyncMock())
        manager.async_current_scanners.return_value = [scanner]
        with (
            mock.patch.object(gate_lock, "APIConnectionManager", Connection),
            mock.patch.object(gate_lock.habluetooth, "BluetoothManager", return_value=manager),
            mock.patch.object(gate_lock.transport, "establish_connection"),
        ):
            async with asyncio.timeout(2), gate_lock.bluetooth_relay("relay", "key"):
                await connected.wait()
                await asyncio.sleep(0)
        self.assertEqual(calls, ["relay", "start", "stop"] * 2)


@asynccontextmanager
async def running(bridge):
    task = asyncio.create_task(bridge.run())
    try:
        yield
    finally:
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)


class BridgeTest(unittest.IsolatedAsyncioTestCase):
    async def test_a_command_interrupts_the_regular_check(self):
        started, answered = asyncio.Event(), asyncio.Event()
        ran = []

        async def run(item):
            ran.append(item.action)
            if item.action == "refresh":
                started.set()
                await asyncio.sleep(60)

        lock = mock.Mock(run=run, connected=False, state=gate_lock.State())
        lock.disconnect = mock.AsyncMock()
        results = []

        def publish(topic, payload, **_options):
            if topic == gate_lock.RESULT_TOPIC:
                results.append(payload)
                answered.set()

        bridge = Bridge(lock, publish)
        async with asyncio.timeout(2), running(bridge):
            await started.wait()
            bridge.submit(command("unlock"))
            await answered.wait()
        self.assertEqual(ran, ["refresh", "unlock"])
        self.assertEqual(results, [{"id": "id", "ok": True}])

    async def test_reports_a_failure(self):
        answered = asyncio.Event()
        lock = mock.Mock(connected=True, state=gate_lock.State())
        lock.run = mock.AsyncMock(side_effect=LockError("no", uncertain=True))
        published = []

        def publish(topic, payload, **_options):
            published.append((topic, payload))
            if topic == gate_lock.RESULT_TOPIC:
                answered.set()

        bridge = Bridge(lock, publish)
        async with asyncio.timeout(2), running(bridge):
            bridge.submit(command("lock"))
            await answered.wait()
        self.assertEqual(
            published[-1],
            (gate_lock.RESULT_TOPIC, {"id": "id", "ok": False, "error": "no", "uncertain": True}),
        )

    async def test_reads_the_lock_soon_after_an_unconfirmed_command(self):
        checked, ran = asyncio.Event(), []

        async def run(item):
            ran.append(item.action)
            if item.action == "unlock":
                raise LockError("no", uncertain=True)
            if item.action == "refresh":
                checked.set()

        lock = mock.Mock(run=run, connected=False, state=gate_lock.State())
        lock.disconnect = mock.AsyncMock()
        bridge = Bridge(lock, mock.Mock())
        async with asyncio.timeout(2), running(bridge):
            bridge.submit(command("unlock"))
            # Someone waits for this one, so it must not wait for the check.
            bridge.submit(command("lock"))
            await checked.wait()
        self.assertEqual(ran, ["unlock", "lock", "refresh"])


if __name__ == "__main__":
    unittest.main()
