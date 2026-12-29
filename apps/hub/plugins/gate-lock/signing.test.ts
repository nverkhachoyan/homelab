import assert from "node:assert/strict";
import { test } from "node:test";
import { signCommand } from "./signing.js";

test("signs a command the way the bridge checks it", () => {
  // The same command and signature are in bridge/test_gate_lock.py.
  const command = { id: "id-1", action: "unlock", expiresAt: 1_800_000_000_000 } as const;
  assert.deepEqual(signCommand("test-secret-test-secret-test-secret", command), {
    ...command,
    signature: "7c46ccfe130d21f81ee1f5c1e356f6ea5796daaa69955222440d182c3b900dac",
  });
});
