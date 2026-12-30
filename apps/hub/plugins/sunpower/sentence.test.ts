import assert from "node:assert/strict";
import { test } from "node:test";
import { describeProduction, describeUse, type PowerReading } from "./sentence.js";

const reading = (changes: Partial<PowerReading>): PowerReading => ({
  online: true,
  productionKw: 3.4,
  consumptionKw: 1.3,
  houseMeterKw: -2.1,
  ...changes,
});

test("production is said in words", () => {
  assert.equal(describeProduction(reading({})), "Making 3.4 kW");
  assert.equal(describeProduction(reading({ productionKw: 0.01 })), "Making no power");
  assert.equal(describeProduction(reading({ productionKw: null })), "Not known");
  assert.equal(describeProduction(reading({ online: false })), "Offline");
});

test("the use says where the power comes from", () => {
  const use = (changes: Partial<PowerReading>) => describeUse(reading(changes));
  assert.equal(use({}), "Home uses 1.3 kW. The rest goes to the grid.");
  assert.equal(
    use({ consumptionKw: 4.6, houseMeterKw: 1.2 }),
    "Home uses 4.6 kW, 1.2 kW of it from the grid.",
  );
  assert.equal(use({ productionKw: 0, houseMeterKw: 1.3 }), "Home uses 1.3 kW, all from the grid.");
  assert.equal(
    use({ consumptionKw: 3.4, houseMeterKw: 0 }),
    "Home uses 3.4 kW, all of it from the sun.",
  );
});

test("what is not measured is left out", () => {
  const use = (changes: Partial<PowerReading>) => describeUse(reading(changes));
  assert.equal(use({ houseMeterKw: null }), "Home uses 1.3 kW.");
  assert.equal(use({ consumptionKw: null }), "2.1 kW goes to the grid.");
  assert.equal(use({ consumptionKw: null, houseMeterKw: null }), "");
  assert.equal(use({ online: false }), "");
});
