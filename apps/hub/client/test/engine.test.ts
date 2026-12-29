import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

const HUB = path.join(import.meta.dirname, "../..");
/** What Node and browsers have, but Hermes, which runs the phone apps, does not. */
const MISSING = /\.toSorted\(|\bstructuredClone\(/;

function listPhoneSources(): string[] {
  return ["client", "plugins"].flatMap((folder) =>
    fs
      .readdirSync(path.join(HUB, folder), { recursive: true, encoding: "utf8" })
      .map((file) => path.join(folder, file))
      .filter(
        (file) =>
          /\.tsx?$/.test(file) && !/node_modules|\.expo|client\/(test|ios|android)\//.test(file),
      )
      .filter((file) => folder === "client" || /\/ui\//.test(file)),
  );
}

test("the phone apps call nothing their engine lacks", () => {
  const sources = listPhoneSources();
  assert.ok(sources.some((file) => file.endsWith("frigate/ui/moments.ts")));
  const broken = sources.filter((file) =>
    MISSING.test(fs.readFileSync(path.join(HUB, file), "utf8")),
  );
  assert.deepEqual(broken, []);
});
