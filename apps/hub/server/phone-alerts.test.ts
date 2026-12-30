import assert from "node:assert/strict";
import { test } from "node:test";
import { PhoneAlerts } from "./phone-alerts.js";
import { createMemoryStore } from "./store.js";

const doorbell = { id: "frigate/doorbell", title: "Doorbell", detail: "" };
const people = { id: "frigate/people", title: "People", detail: "" };

test("people get every alert until they turn it off", () => {
  const alerts = new PhoneAlerts();
  assert.deepEqual(alerts.getSettings("sam", [doorbell, people]), {
    alerts: [
      { ...doorbell, enabled: true },
      { ...people, enabled: true },
    ],
  });
});

test("one person's choices leave everyone else alone, also after a restart", () => {
  const store = createMemoryStore<Record<string, Record<string, boolean>>>();
  const alerts = new PhoneAlerts(store);
  alerts.update("sam", { [doorbell.id]: false });
  alerts.update("sam", { [people.id]: false });
  alerts.update("sam", { [people.id]: true });
  for (const current of [alerts, new PhoneAlerts(store)]) {
    assert.equal(current.isWanted("sam", doorbell.id), false);
    assert.equal(current.isWanted("sam", people.id), true);
    assert.equal(current.isWanted("max", doorbell.id), true);
  }
});
