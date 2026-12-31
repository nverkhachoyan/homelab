// biome-ignore-all lint/suspicious/noTemplateCurlyInString: tests YAML secret placeholder syntax
import assert from "node:assert/strict";
import { test } from "node:test";
import { fillSecrets, parseConfig } from "./config.js";

test("fills secrets from the environment at any depth", () => {
  assert.deepEqual(fillSecrets({ a: ["Bearer ${TOKEN}", 1], b: null }, { TOKEN: "x" }), {
    a: ["Bearer x", 1],
    b: null,
  });
  assert.throws(() => fillSecrets("${TOKEN}", { TOKEN: " " }), /TOKEN is not set/);
});

test("leaves plugin secrets to the plugins, so one missing secret cannot stop the hub", () => {
  const { hub, plugins } = parseConfig(
    "apiToken: secret\nplugins:\n  solar:\n    password: ${NOT_SET}\n  empty:\n",
  );
  assert.equal(hub.port, 8080);
  assert.deepEqual(plugins, { solar: { password: "${NOT_SET}" }, empty: null });
});

test("starts with a file from before quiet hours were removed", () => {
  assert.equal(parseConfig('apiToken: a\nquietHours: "22-8"').hub.port, 8080);
});

test("rejects unknown and malformed settings", () => {
  assert.throws(() => parseConfig("apiToken: a\nquiethours: 22-8"), /quiethours/);
  assert.throws(() => parseConfig("apiToken: a\nport: high"), /port/);
  assert.throws(() => parseConfig(""), /apiToken/);
  assert.throws(() => parseConfig("tokens: {}"), /apiToken/);
  assert.throws(() => parseConfig("tokens:\n  notify:\n    token: a\n    scopes: []"), /scopes/);
  assert.throws(
    () => parseConfig("tokens:\n  notify:\n    token: a\n    scopes: [bogus]"),
    /scopes/,
  );
});

test("accepts named scoped tokens with or without apiToken", () => {
  const { hub } = parseConfig(
    "tokens:\n  notify:\n    token: tok-1\n    scopes: [notify, mcp]\n  reader:\n    token: tok-2\n    scopes: [read]\n",
  );
  assert.equal(hub.apiToken, undefined);
  assert.deepEqual(hub.tokens, {
    notify: { token: "tok-1", scopes: ["notify", "mcp"] },
    reader: { token: "tok-2", scopes: ["read"] },
  });
});

test("accepts optional mqtt.clientId", () => {
  const { hub } = parseConfig(
    "apiToken: secret\nmqtt:\n  url: mqtt://localhost:1883\n  clientId: hub-local\n",
  );
  assert.equal(hub.mqtt?.clientId, "hub-local");
  assert.throws(
    () => parseConfig('apiToken: secret\nmqtt:\n  url: mqtt://localhost:1883\n  clientId: ""\n'),
    /clientId/,
  );
});

test("validates database and oidc configuration", () => {
  assert.throws(
    () =>
      parseConfig(`
oidc:
  issuer: https://auth.example.com
  clientId: cid
  clientSecret: csec
  publicUrl: https://hub.example.com
`),
    /database/,
  );

  const { hub } = parseConfig(`
database:
  url: postgres://hub:pw@postgres:5432/hub
oidc:
  issuer: https://auth.example.com
  clientId: cid
  clientSecret: csec
  publicUrl: https://hub.example.com
`);
  assert.equal(hub.database?.url, "postgres://hub:pw@postgres:5432/hub");
  assert.deepEqual(hub.database?.retention, {
    activityDays: 90,
    notificationsDays: 90,
    thermostatEventsDays: 365,
    solarSamplesDays: 30,
  });
  assert.equal(hub.oidc?.adminGroup, "admin");
  assert.equal(hub.oidc?.sessionTtlDays, 60);
  assert.deepEqual(hub.oidc?.mobileRedirectSchemes, ["hub"]);

  const { hub: customRetention } = parseConfig(`
apiToken: secret
database:
  url: postgres://hub:pw@postgres:5432/hub
  retention:
    activityDays: 30
    solarSamplesDays: 14
`);
  assert.deepEqual(customRetention.database?.retention, {
    activityDays: 30,
    notificationsDays: 90,
    thermostatEventsDays: 365,
    solarSamplesDays: 14,
  });
});

test("validates trustProxy and trustedProxyCidrs settings", () => {
  const { hub: defaults } = parseConfig("apiToken: secret");
  assert.equal(defaults.trustProxy, "none");
  assert.deepEqual(defaults.trustedProxyCidrs, []);

  for (const mode of ["none", "forwarded", "cloudflare"] as const) {
    const { hub } = parseConfig(`apiToken: secret\ntrustProxy: ${mode}\n`);
    assert.equal(hub.trustProxy, mode);
  }
  assert.throws(() => parseConfig("apiToken: secret\ntrustProxy: all\n"), /trustProxy/);

  const { hub: withCidrs } = parseConfig(`
apiToken: secret
trustProxy: forwarded
trustedProxyCidrs:
  - " 10.42.0.0/16 "
  - 127.0.0.1
  - "fd00::/8"
  - "::1"
`);
  assert.deepEqual(withCidrs.trustedProxyCidrs, ["10.42.0.0/16", "127.0.0.1", "fd00::/8", "::1"]);

  for (const bad of [
    "not-an-ip",
    "10.42.0.0/33",
    "10.42.0.0/-1",
    "10.42.0.0/abc",
    "10.42.0.0/",
    "10.42.0.0/16/8",
    "::1/129",
    "",
  ]) {
    assert.throws(
      () => parseConfig(`apiToken: secret\ntrustedProxyCidrs: [${JSON.stringify(bad)}]\n`),
      /trustedProxyCidrs/,
      bad,
    );
  }
});
