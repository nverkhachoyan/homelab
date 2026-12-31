import { Hono } from "hono";
import { z } from "zod";
import type { PushTokenStore } from "../db/push-token-store.js";
import { EXPO_PUSH_TOKEN } from "../expo-push.js";
import { readBody } from "../http.js";
import { type AppEnv, requireUser } from "./context.js";

const pushTokenSchema = z.object({
  token: z.string().max(256).regex(EXPO_PUSH_TOKEN, "not an Expo push token"),
  platform: z.enum(["ios", "android"]),
  deviceName: z.string().trim().min(1).max(120).optional(),
});

const deletePushTokenSchema = z.object({ token: z.string().min(1).max(256) });

export interface DeviceRoutesOptions {
  pushTokens?: PushTokenStore;
}

export function createDeviceRoutes({ pushTokens }: DeviceRoutesOptions) {
  const app = new Hono<AppEnv>();
  const requireSignedInSession = requireUser("push notifications need a signed-in user session", {
    requireSession: true,
  });

  app.post("/devices/push-token", requireSignedInSession, async (c) => {
    const user = c.get("user");
    const sessionId = c.get("sessionId");
    if (!pushTokens || !user || !sessionId) {
      return c.json({ error: "push notifications need a signed-in user session" }, 400);
    }
    const body = await readBody(c, pushTokenSchema);
    await pushTokens.upsertToken({ ...body, userId: user.id, sessionId });
    return c.json({ ok: true });
  });

  app.delete("/devices/push-token", requireSignedInSession, async (c) => {
    const user = c.get("user");
    if (!pushTokens || !user) {
      return c.json({ error: "push notifications need a signed-in user session" }, 400);
    }
    const token = c.req.query("token") || (await readBody(c, deletePushTokenSchema)).token;
    await pushTokens.deleteToken(token, user.id);
    return c.json({ ok: true });
  });

  return app;
}
