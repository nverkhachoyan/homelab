import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import type { PushTokenStore } from "../db/push-token-store.js";
import { EXPO_PUSH_TOKEN } from "../expo-push.js";
import { readBody } from "../http.js";
import { type AppEnv, getRequiredUser, requireUser } from "./context.js";

const SESSION_REQUIRED_ERROR = "push notifications need a signed-in user session";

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
  const requireSignedInSession = requireUser(SESSION_REQUIRED_ERROR, {
    requireSession: true,
  });

  app.post("/devices/push-token", requireSignedInSession, async (c) => {
    const user = getRequiredUser(c, SESSION_REQUIRED_ERROR);
    const sessionId = c.get("sessionId");
    if (!pushTokens || !sessionId) {
      return c.json({ error: SESSION_REQUIRED_ERROR }, 400);
    }
    const body = await readBody(c, pushTokenSchema);
    await pushTokens.upsertToken({ ...body, userId: user.id, sessionId });
    return c.json({ ok: true });
  });

  app.delete("/devices/push-token", requireSignedInSession, async (c) => {
    const user = getRequiredUser(c, SESSION_REQUIRED_ERROR);
    if (!pushTokens) {
      return c.json({ error: SESSION_REQUIRED_ERROR }, 400);
    }
    const queryToken = c.req.query("token");
    let token: string;
    if (queryToken !== undefined) {
      const parsed = deletePushTokenSchema.safeParse({ token: queryToken });
      if (!parsed.success) {
        throw new HTTPException(400, { message: z.prettifyError(parsed.error) });
      }
      token = parsed.data.token;
    } else {
      token = (await readBody(c, deletePushTokenSchema)).token;
    }
    await pushTokens.deleteToken(token, user.id);
    return c.json({ ok: true });
  });

  return app;
}
