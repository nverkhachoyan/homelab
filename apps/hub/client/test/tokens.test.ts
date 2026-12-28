import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { type ColorScheme, metrics, palettes } from "../theme/tokens.ts";

const css = fs.readFileSync(new URL("../../web/styles/base.css", import.meta.url), "utf8");

function cssTokens(scheme: ColorScheme): Record<string, string> {
  const block = css.split(`:root[data-theme="${scheme}"] {`)[1].split("}")[0];
  return Object.fromEntries(
    [...block.matchAll(/--([\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [
      name.replace(/-(\w)/g, (_, char: string) => char.toUpperCase()),
      value,
    ]),
  );
}

function toReactNative(value: string): string {
  return value
    .replace(
      /rgb\((\d+) (\d+) (\d+) \/ (\d+)%\)/g,
      (_, r, g, b, alpha) => `rgba(${r}, ${g}, ${b}, ${Number(alpha) / 100})`,
    )
    .replace(/^(.*?\)) inset/, "inset $1");
}

for (const scheme of ["dark", "light"] as const) {
  test(`the ${scheme} palette matches the web dashboard`, () => {
    const { radius, controlRadius, gap, ...colors } = cssTokens(scheme);
    const expected = Object.fromEntries(
      Object.entries(colors).map(([name, value]) => [name, toReactNative(value)]),
    );
    assert.deepEqual({ ...palettes[scheme] }, expected);
    if (scheme === "dark") {
      assert.deepEqual(
        [radius, controlRadius, gap],
        [metrics.radius, metrics.controlRadius, metrics.gap].map((value) => `${value}px`),
      );
    }
  });
}
