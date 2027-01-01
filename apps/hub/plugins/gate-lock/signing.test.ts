import assert from "node:assert/strict";
import { test } from "node:test";
import { isSameSignature, signCommand, signResult, signState } from "./signing.js";

const SECRET = "test-secret-test-secret-test-secret";

test("signs a command the way the bridge checks it", () => {
  // The same command and signature are in bridge/test_gate_lock.py.
  const command = { id: "id-1", action: "unlock", expiresAt: 1_800_000_000_000 } as const;
  assert.deepEqual(signCommand(SECRET, command), {
    ...command,
    signature: "7c46ccfe130d21f81ee1f5c1e356f6ea5796daaa69955222440d182c3b900dac",
  });
});

test("expects the signatures that the bridge makes", () => {
  // The same reports and signatures are in bridge/test_gate_lock.py.
  const state = {
    reachable: true,
    locked: false,
    batteryPercent: 90,
    checkedAt: "2026-12-31T20:00:00.000+00:00",
  };
  assert.equal(
    signState(SECRET, state),
    "9ada84ae42aad36924639ab865121ca65e9726a39ec653d78cf5290eb9188e98",
  );
  const error = "The lock did not confirm. Check it";
  assert.equal(
    signResult(SECRET, { id: "id-1", ok: false, error, uncertain: true }),
    "beadc788a391174f0cc0d308d8a02b2828c02f6e8052205376c7552ca8264cc4",
  );
  assert.equal(
    signResult(SECRET, { id: "id-1", ok: true }),
    "d91d3a9649228f7b6017462fcaf2026e4a21c986b93e5b7afb4ab70be11ff6a5",
  );
});

test("compares signatures of any length", () => {
  assert.equal(isSameSignature("abc", "abc"), true);
  for (const other of ["abd", "ab", "", "abcd", "äbc"]) {
    assert.equal(isSameSignature("abc", other), false);
  }
});
