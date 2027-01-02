import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { getConfig } from "expo/config";
import { PUSH_PREVIEW_KEYCHAIN_SERVICE } from "../lib/push.ts";

const projectRoot = fileURLToPath(new URL("..", import.meta.url));
const initialTeam = process.env.APPLE_TEAM_ID;

function configFor(team: string | undefined) {
  if (team === undefined) delete process.env.APPLE_TEAM_ID;
  else process.env.APPLE_TEAM_ID = team;
  return getConfig(projectRoot, { skipSDKVersionRequirement: true }).exp;
}

after(() => {
  configFor(initialTeam);
});

const shared = `$(AppIdentifierPrefix)${PUSH_PREVIEW_KEYCHAIN_SERVICE}`;

test("the app's own Keychain group stays first, so the session stays private", () => {
  assert.deepEqual(configFor(undefined).ios?.entitlements?.["keychain-access-groups"], [
    "$(AppIdentifierPrefix)me.nverk.hub",
    shared,
  ]);
});

test("the app reads the group that it shares from its Info.plist", () => {
  assert.equal(configFor(undefined).ios?.infoPlist?.HubKeychainAccessGroup, shared);
});

test("the signing team names the shared Keychain group", () => {
  const { ios, extra } = configFor(" TESTTEAM01 ");
  assert.equal(ios?.appleTeamId, "TESTTEAM01");
  assert.equal(extra?.pushPreviewKeychainGroup, `TESTTEAM01.${PUSH_PREVIEW_KEYCHAIN_SERVICE}`);
});

test("a build without a team ID has neither", () => {
  for (const team of [undefined, "", "  "]) {
    const { ios, extra } = configFor(team);
    assert.equal(ios?.appleTeamId, undefined);
    assert.equal(extra?.pushPreviewKeychainGroup, undefined);
  }
});

test("EAS learns about the extension without losing the rest of `extra`", () => {
  const { extra } = configFor(undefined);
  assert.ok(extra?.eas.projectId);
  assert.ok(extra?.router);
  const extensions = extra?.eas.build.experimental.ios.appExtensions;
  assert.equal(extensions.length, 1);
  assert.equal(extensions[0].bundleIdentifier, "me.nverk.hub.notifications");
  assert.ok(extensions[0].entitlements["keychain-access-groups"].includes(shared));
});
