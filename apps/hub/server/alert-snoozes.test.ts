import assert from "node:assert/strict";
import { test } from "node:test";
import { eq } from "drizzle-orm";
import { AlertSnoozes } from "./alert-snoozes.js";
import { PostgresAuthStore } from "./db/auth-store.js";
import { userAlertSnoozes, users } from "./db/schema.js";
import { openTestDb } from "./db/test-db.js";

const MINUTE = 60_000;
const START = Date.parse("2026-12-30T12:00:00Z");
const DOORBELL = "frigate/doorbell";
const PEOPLE = "frigate/people";
const iso = (minutes: number) => new Date(START + minutes * MINUTE).toISOString();

test("a snooze of the whole alert covers every camera, and a camera's only its own", () => {
  const snoozes = new AlertSnoozes({ now: () => START });
  assert.deepEqual(snoozes.snooze("max", DOORBELL, 15 * MINUTE, "front_door"), {
    alertId: DOORBELL,
    scope: "front_door",
    snoozedUntil: iso(15),
  });
  assert.equal(snoozes.isSnoozed("max", DOORBELL, "front_door"), true);
  assert.equal(snoozes.isSnoozed("max", DOORBELL, "garage"), false);
  assert.equal(snoozes.isSnoozed("max", DOORBELL), false);
  assert.equal(snoozes.isSnoozed("max", DOORBELL, ""), false);
  assert.equal(snoozes.isSnoozed("max", PEOPLE, "front_door"), false);

  snoozes.snooze("max", PEOPLE, 15 * MINUTE);
  for (const camera of [undefined, "", "front_door", "garage"]) {
    assert.equal(snoozes.isSnoozed("max", PEOPLE, camera), true, camera);
  }
  assert.equal(snoozes.isSnoozed("sam", PEOPLE), false);
  assert.deepEqual(snoozes.getActiveSnoozes("sam"), []);
});

test("a snooze ends at the time it was given", () => {
  let now = START;
  const snoozes = new AlertSnoozes({ now: () => now });
  snoozes.snooze("max", DOORBELL, 15 * MINUTE);
  snoozes.snooze("max", PEOPLE, 30 * MINUTE, "garage");

  now = START + 15 * MINUTE - 1;
  assert.equal(snoozes.isSnoozed("max", DOORBELL), true);
  assert.equal(snoozes.getActiveSnoozes("max").length, 2);

  now = START + 15 * MINUTE;
  assert.equal(snoozes.isSnoozed("max", DOORBELL), false);
  assert.deepEqual(snoozes.getActiveSnoozes("max"), [
    { alertId: PEOPLE, scope: "garage", snoozedUntil: iso(30) },
  ]);

  now = START + 30 * MINUTE;
  assert.equal(snoozes.isSnoozed("max", PEOPLE, "garage"), false);
  assert.deepEqual(snoozes.getActiveSnoozes("max"), []);
});

test("clearing ends exactly one snooze, and active ones are listed in a fixed order", () => {
  const snoozes = new AlertSnoozes({ now: () => START });
  snoozes.snooze("max", PEOPLE, MINUTE);
  snoozes.snooze("max", DOORBELL, MINUTE, "garage");
  snoozes.snooze("max", DOORBELL, MINUTE, "front_door");
  snoozes.snooze("max", DOORBELL, MINUTE);
  snoozes.snooze("sam", DOORBELL, MINUTE);
  assert.deepEqual(
    snoozes.getActiveSnoozes("max").map(({ alertId, scope }) => [alertId, scope]),
    [
      [DOORBELL, undefined],
      [DOORBELL, "front_door"],
      [DOORBELL, "garage"],
      [PEOPLE, undefined],
    ],
  );

  snoozes.clear("max", DOORBELL);
  assert.equal(snoozes.isSnoozed("max", DOORBELL), false);
  assert.equal(snoozes.isSnoozed("max", DOORBELL, "garage"), true);
  snoozes.clear("max", DOORBELL, "garage");
  assert.equal(snoozes.isSnoozed("max", DOORBELL, "garage"), false);
  assert.equal(snoozes.isSnoozed("max", DOORBELL, "front_door"), true);
  assert.equal(snoozes.isSnoozed("sam", DOORBELL), true);
  snoozes.clear("nobody", DOORBELL);
});

test("snoozes survive a restart until they run out or are cleared", async (t) => {
  const { db } = await openTestDb(t);
  const auth = new PostgresAuthStore(db);
  const max = await auth.upsertUserFromOidc({ sub: "max", name: "max", role: "member" });
  const sam = await auth.upsertUserFromOidc({ sub: "sam", name: "sam", role: "member" });
  let now = START;
  const restart = async () => {
    const next = new AlertSnoozes({ db, now: () => now });
    await next.load();
    return next;
  };

  const first = new AlertSnoozes({ db, now: () => now });
  first.snooze(max.id, DOORBELL, 5 * MINUTE);
  first.snooze(max.id, DOORBELL, 20 * MINUTE);
  first.snooze(max.id, PEOPLE, 10 * MINUTE, "garage");
  first.snooze(max.id, PEOPLE, 10 * MINUTE);
  first.clear(max.id, PEOPLE);
  first.snooze(sam.id, PEOPLE, 60 * MINUTE);
  first.snooze("dev", DOORBELL, MINUTE);
  await first.flush();

  const second = await restart();
  assert.deepEqual(second.getActiveSnoozes(max.id), [
    { alertId: DOORBELL, snoozedUntil: iso(20) },
    { alertId: PEOPLE, scope: "garage", snoozedUntil: iso(10) },
  ]);
  assert.deepEqual(second.getActiveSnoozes(sam.id), [{ alertId: PEOPLE, snoozedUntil: iso(60) }]);
  assert.deepEqual(second.getActiveSnoozes("dev"), [], "only real users are saved");

  now = START + 20 * MINUTE;
  const third = await restart();
  assert.deepEqual(third.getActiveSnoozes(max.id), []);
  assert.equal(third.isSnoozed(sam.id, PEOPLE), true);

  await db.delete(users).where(eq(users.id, sam.id));
  assert.deepEqual(
    await db.select().from(userAlertSnoozes).where(eq(userAlertSnoozes.userId, sam.id)),
    [],
  );
});
