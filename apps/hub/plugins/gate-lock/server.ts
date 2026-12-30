import { definePlugin, getUser, HttpError, z } from "../../server/sdk.js";
import { GateLock, LockCommandError } from "./gate-lock.js";

const PAGE = "/devices";

export const settingsSchema = z.strictObject({
  name: z.string().default("Gate"),
  /** Shared with the bridge, which acts only on commands signed with it. */
  secret: z.string().min(32),
});

// There are no `tools` on purpose: AI agents and voice assistants must not control the lock.
export default definePlugin({
  settings: settingsSchema,

  setup({ settings, mqtt, log, events, recordActivity, pushToEligible }) {
    const { name } = settings;
    const lock = new GateLock({
      ...settings,
      mqtt,
      log,
      onChange: () => events.emit("invalidate", { topic: "gate-lock" }),
    });

    const alertPhones = (title: string, body: string) =>
      void pushToEligible({ title, body, urgent: true, data: { url: PAGE } });

    return {
      routes(app) {
        app.get("/status", (c) => c.json(lock.getStatus()));

        app.post("/refresh", async (c) => {
          await lock.run("refresh");
          return c.json(lock.getStatus());
        });

        app.post("/lock", async (c) => {
          await lock.run("lock");
          recordActivity({ category: "security", title: `${name} locked`, tone: "ok" });
          return c.json(lock.getStatus());
        });

        app.post("/unlock", async (c) => {
          const user = getUser(c);
          // The hub has already checked that they have control access.
          if (!user) throw new HttpError(403, { message: "Sign in to unlock" });

          try {
            await lock.run("unlock");
          } catch (err) {
            if (err instanceof LockCommandError && err.uncertain) {
              const detail = `${user.name} · not confirmed by the lock`;
              recordActivity({
                category: "security",
                title: `${name} may be unlocked`,
                detail,
                tone: "warn",
              });
              alertPhones(`${name} may be unlocked`, detail);
            }
            throw err;
          }
          recordActivity({
            category: "security",
            title: `${name} unlocked`,
            detail: user.name,
            tone: "warn",
          });
          alertPhones(`${name} unlocked`, `By ${user.name}, from the hub`);
          return c.json(lock.getStatus());
        });
      },
      alerts: () => lock.getAlerts(),
    };
  },
});
