import assert from "node:assert/strict";
import { test } from "node:test";
import { syncPocketId } from "./pocket-id.js";

test("syncPocketId paginates Pocket ID v3 admin endpoints, excludes adminGroup, and maps roles", async () => {
  const seen: string[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    seen.push(url);
    assert.equal(new Headers(init?.headers).get("x-api-key"), "pk-key");

    if (url.includes("/api/admin/user-groups")) {
      return new Response("not found", { status: 404 });
    }
    if (url.includes("/api/admin/groups") && url.includes("pagination%5Bpage%5D=1")) {
      return Response.json({
        data: [
          { id: "g1", name: "admin", friendlyName: "Administrators" },
          { id: "g2", name: "family", friendlyName: "Family Members" },
        ],
        pagination: { totalPages: 2 },
      });
    }
    if (url.includes("/api/admin/groups") && url.includes("pagination%5Bpage%5D=2")) {
      return Response.json({
        data: [{ id: "g3", name: "guests", friendlyName: "" }],
        pagination: { totalPages: 2 },
      });
    }
    if (url.includes("/api/admin/users")) {
      return Response.json({
        data: [
          { id: "sub-admin", userGroups: [{ name: "admin" }, { name: "family" }] },
          { id: "sub-guest", groups: [{ name: "guests" }] },
        ],
        pagination: { totalPages: 1 },
      });
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const result = await syncPocketId(
    {
      issuer: "https://auth.example.com",
      apiUrl: "http://pocket-id.auth.svc:1411",
      apiKey: "pk-key",
      adminGroup: "admin",
    },
    fetchImpl,
  );

  assert.deepEqual(result.groups, [
    { name: "family", friendlyName: "Family Members" },
    { name: "guests", friendlyName: "guests" },
  ]);
  assert.deepEqual(result.userMemberships.get("sub-admin"), {
    groups: ["admin", "family"],
    role: "admin",
  });
  assert.deepEqual(result.userMemberships.get("sub-guest"), {
    groups: ["guests"],
    role: "member",
  });
  assert.equal(result.complete, true);
  assert.ok(seen.every((url) => url.startsWith("http://pocket-id.auth.svc:1411/")));
});

test("syncPocketId parses disabled users and flags truncated user lists", async () => {
  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input);
    if (url.includes("/api/admin/user-groups")) {
      return Response.json({ data: [], pagination: { totalPages: 1 } });
    }
    if (url.includes("/api/admin/users")) {
      return Response.json({
        data: [{ id: "sub-1", disabled: true, userGroups: [{ name: "family" }] }],
        pagination: { totalPages: 25 },
      });
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const result = await syncPocketId(
    {
      issuer: "https://auth.example.com",
      apiKey: "pk-key",
      adminGroup: "admin",
    },
    fetchImpl,
  );
  assert.equal(result.complete, false);
  assert.deepEqual(result.userMemberships.get("sub-1"), {
    groups: ["family"],
    role: "member",
    disabled: true,
  });
});
