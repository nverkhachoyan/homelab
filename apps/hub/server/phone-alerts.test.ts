import assert from "node:assert/strict";
import { test } from "node:test";
import { PhoneAlerts } from "./phone-alerts.js";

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

test("one person's choices leave everyone else alone", () => {
  const alerts = new PhoneAlerts();
  alerts.update("sam", { [doorbell.id]: false });
  alerts.update("sam", { [people.id]: false });
  alerts.update("sam", { [people.id]: true });
  assert.equal(alerts.isWanted("sam", doorbell.id), false);
  assert.equal(alerts.isWanted("sam", people.id), true);
  assert.equal(alerts.isWanted("max", doorbell.id), true);
});
