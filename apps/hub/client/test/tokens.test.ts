import assert from "node:assert/strict";
import { test } from "node:test";
import { metrics, palettes } from "../theme/tokens.ts";

const HEX = /^#[0-9a-f]{6}$/;
const RGBA = /rgba\((\d{1,3}), (\d{1,3}), (\d{1,3}), (0(?:\.\d+)?|1)\)/;
const SHADOW = new RegExp(`^(?:inset )?(?:-?\\d+(?:px)? ){2,4}${RGBA.source}$`);

function isColor(value: string): boolean {
  if (HEX.test(value)) return true;
  const match = new RegExp(`^${RGBA.source}$`).exec(value);
  return match?.slice(1, 4).every((channel) => Number(channel) <= 255) ?? false;
}

test("both palettes define the same tokens", () => {
  assert.deepEqual(Object.keys(palettes.light).sort(), Object.keys(palettes.dark).sort());
});

for (const [scheme, palette] of Object.entries(palettes)) {
  test(`the ${scheme} palette has only valid colors and shadows`, () => {
    for (const [name, value] of Object.entries(palette)) {
      const valid = name.startsWith("shadow")
        ? value.split(/, (?=inset|-?\d+(?:px)? )/).every((shadow) => SHADOW.test(shadow))
        : isColor(value);
      assert.ok(valid, `${name}: ${value}`);
    }
  });

  test(`the ${scheme} palette keeps text and backgrounds opaque`, () => {
    for (const name of ["bg", "surface", "surface2", "text", "textSecondary", "muted"] as const) {
      assert.match(palette[name], HEX, name);
    }
  });
}

test("the palettes differ where the scheme has to show", () => {
  for (const name of ["bg", "surface", "text", "border"] as const) {
    assert.notEqual(palettes.dark[name], palettes.light[name], name);
  }
});

test("metrics are positive whole numbers with usable touch targets", () => {
  for (const [name, value] of Object.entries(metrics)) {
    assert.ok(Number.isInteger(value) && value > 0, `${name}: ${value}`);
  }
  assert.ok(metrics.touchTarget >= 44);
  assert.ok(metrics.tabBarHeight >= metrics.touchTarget);
  assert.ok(metrics.controlRadius < metrics.radius);
  assert.ok(metrics.mobileGap < metrics.gap);
});
