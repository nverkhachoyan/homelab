import { Hono } from "hono";
import { z } from "zod";
import { PUSH_CAPABILITIES, type PushTokenStore } from "../db/push-token-store.js";
import { EXPO_PUSH_TOKEN } from "../expo-push.js";
import { readBody, readQuery } from "../http.js";
import { type AppEnv, getRequiredUser } from "./context.js";

const SESSION_REQUIRED_ERROR = "push notifications need a signed-in user session";

const pushTokenSchema = z.object({
  token: z.string().max(256).regex(EXPO_PUSH_TOKEN, "not an Expo push token"),
  platform: z.enum(["ios", "android"]),
  deviceName: z.string().trim().min(1).max(120).optional(),
  capabilities: z.array(z.enum(PUSH_CAPABILITIES)).max(16).optional(),
});

const deletePushTokenSchema = z.object({ token: z.string().min(1).max(256) });

export interface DeviceRoutesOptions {
  pushTokens?: PushTokenStore;
}

export function createDeviceRoutes({ pushTokens }: DeviceRoutesOptions) {
  const app = new Hono<AppEnv>();

  app.post("/devices/push-token", async (c) => {
    const user = getRequiredUser(c, SESSION_REQUIRED_ERROR);
    const sessionId = c.get("sessionId");
    if (!pushTokens || !sessionId) {
      return c.json({ error: SESSION_REQUIRED_ERROR }, 400);
    }
    const body = await readBody(c, pushTokenSchema);
    const { snapshotToken } = await pushTokens.upsertToken({
      ...body,
      userId: user.id,
      sessionId,
    });
    return c.json({ ok: true, snapshotToken });
  });

  app.delete("/devices/push-token", async (c) => {
    const user = getRequiredUser(c, SESSION_REQUIRED_ERROR);
    if (!pushTokens || !c.get("sessionId")) {
      return c.json({ error: SESSION_REQUIRED_ERROR }, 400);
    }
    const { token } =
      c.req.query("token") !== undefined
        ? readQuery(c, deletePushTokenSchema)
        : await readBody(c, deletePushTokenSchema);
    await pushTokens.deleteToken(token, user.id);
    return c.json({ ok: true });
  });

  return app;
}
