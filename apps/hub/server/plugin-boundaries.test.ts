import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

const PLUGINS = "plugins";
const SERVER_SDK = path.join("server", "sdk");
const WEB_SDK = path.join("web", "sdk");
const CLIENT_SDK = path.join("client", "sdk");
const SDKS = [SERVER_SDK, WEB_SDK, CLIENT_SDK];

function listSources(dir: string): string[] {
  return fs
    .readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((file) => /\.tsx?$/.test(file) && !/node_modules|dist/.test(file))
    .map((file) => path.join(dir, file));
}

function parseImports(file: string, source: string): string[] {
  return [...source.matchAll(/\b(?:from|import)\s*\(?\s*"(\.[^"]+)"/g)].map(([, target]) =>
    path.join(path.dirname(file), target).replace(/\.js$/, ""),
  );
}

const listImports = (file: string) => parseImports(file, fs.readFileSync(file, "utf8"));

function sdkFor(file: string): string {
  const [, , ...inPlugin] = file.split(path.sep);
  if (inPlugin[0] === "ui.tsx" || inPlugin[0] === "ui") return CLIENT_SDK;
  return file.endsWith(".tsx") ? WEB_SDK : SERVER_SDK;
}

function findFile(target: string): string | undefined {
  return [target, `${target}.ts`, `${target}.tsx`, path.join(target, "index.ts")].find(
    (file) => /\.tsx?$/.test(file) && fs.existsSync(file),
  );
}

function findForbiddenImports(plugin: string): string[] {
  const root = path.join(PLUGINS, plugin);
  return listSources(root).flatMap((file) =>
    listImports(file)
      .filter((target) => !target.startsWith(root + path.sep) && !SDKS.includes(target))
      .map((target) => `${file} imports ${target}`),
  );
}

function findReachedSdks(entry: string): Set<string> {
  const reached = new Set<string>();
  const seen = new Set([entry]);
  for (const file of seen) {
    for (const target of listImports(file)) {
      if (SDKS.includes(target)) reached.add(target);
      const next = target.startsWith(PLUGINS + path.sep) ? findFile(target) : undefined;
      if (next) seen.add(next);
    }
  }
  return reached;
}

test("plugins import only their own files and the SDK", () => {
  assert.deepEqual(fs.readdirSync(PLUGINS).flatMap(findForbiddenImports), []);
});

test("server, web and universal plugin files each reach only their own SDK", () => {
  const violations = listSources(PLUGINS).flatMap((file) =>
    [...findReachedSdks(file)]
      .filter((sdk) => sdk !== sdkFor(file))
      .map((sdk) => `${file} reaches ${sdk}`),
  );
  assert.deepEqual(violations, []);
});

test("files are matched to the SDK of the place they run in", () => {
  const inPlugin = (...parts: string[]) => path.join(PLUGINS, "example", ...parts);
  assert.equal(sdkFor(inPlugin("server.ts")), SERVER_SDK);
  assert.equal(sdkFor(inPlugin("web.tsx")), WEB_SDK);
  assert.equal(sdkFor(inPlugin("ui.tsx")), CLIENT_SDK);
  assert.equal(sdkFor(inPlugin("ui", "Chart.tsx")), CLIENT_SDK);
});

test("static, side-effect and dynamic imports are all seen", () => {
  const file = path.join(PLUGINS, "example", "ui.tsx");
  const source =
    'import { a } from "./a.js";\nimport "../../web/sdk";\nimport("../../server/sdk.js");';
  assert.deepEqual(parseImports(file, source), [
    path.join(PLUGINS, "example", "a"),
    WEB_SDK,
    SERVER_SDK,
  ]);
});
