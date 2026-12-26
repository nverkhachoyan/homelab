import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "../../server/sdk.js";
import { createBackupTools } from "./mcp-tools.js";
import type { BackupStatus } from "./types.js";

const status: BackupStatus = {
  online: true,
  vms: [
    {
      id: "100",
      name: "media",
      count: 3,
      latestAt: "2026-01-01T00:00:00.000Z",
      stale: false,
      failedVerification: false,
    },
  ],
  usedBytes: 10,
  totalBytes: 100,
};

test("get_backup_status takes no arguments and returns the status as JSON", async () => {
  const [tool, ...rest] = createBackupTools({ getStatus: () => status });
  assert.equal(rest.length, 0);
  assert.equal(tool.name, "get_backup_status");

  const schema = z.toJSONSchema(tool.inputSchema, { io: "input", unrepresentable: "any" });
  assert.equal(schema.type, "object");
  assert.deepEqual(schema.properties, {});
  assert.equal(schema.required, undefined);

  assert.deepEqual(JSON.parse(await tool.run({})), status);
});
