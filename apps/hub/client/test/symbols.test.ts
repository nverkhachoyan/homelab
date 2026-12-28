import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

const CLIENT = path.join(import.meta.dirname, "..");
const PLUGINS = path.join(CLIENT, "../plugins");
const IMPORT = /import \{([^}]*)\} from "lucide-react-native"/g;

function listSources(dir: string): string[] {
  return fs
    .readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((file) => /\.tsx?$/.test(file) && !/node_modules|\.expo/.test(file))
    .map((file) => path.join(dir, file));
}

function listIcons(file: string): string[] {
  return [...fs.readFileSync(file, "utf8").matchAll(IMPORT)].flatMap(([, names]) =>
    names
      .split(",")
      .map((name) => name.trim())
      .filter((name) => name && !name.startsWith("type ")),
  );
}

test("every icon has an SF Symbol on iOS", () => {
  const mapped = new Set(listIcons(path.join(CLIENT, "lib/symbols.ios.ts")));
  const sources = [
    path.join(CLIENT, "sections.ts"),
    ...listSources(path.join(CLIENT, "components")),
    ...listSources(PLUGINS),
  ];
  const missing = sources.flatMap((file) =>
    listIcons(file)
      .filter((name) => !mapped.has(name))
      .map((name) => `${path.relative(CLIENT, file)}: ${name}`),
  );
  assert.deepEqual(missing, []);
});
