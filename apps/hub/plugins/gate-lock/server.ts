import { definePlugin, getUser, HttpError, upstream, z } from "../../server/sdk.js";
import { type CommandHistory, GateLock, LockCommandError } from "./gate-lock.js";

export const settingsSchema = z.strictObject({
  name: z.string().default("Gate"),
  /** Shared with the bridge, which acts only on commands signed with it. */
  secret: z.string().min(32),
});

// There are no `tools` on purpose: AI agents and voice assistants must not control the lock.
export default definePlugin({
  settings: settingsSchema,

  setup({ settings, mqtt, log, events, store, recordActivity }) {
    const { name } = settings;
    const lock = new GateLock({
      ...settings,
      mqtt,
      log,
      store: store<CommandHistory>("commands"),
      onChange: () => events.emit("invalidate", { topic: "gate-lock" }),
    });

    const recordMayBeUnlocked = (by: string | null, reason: string) => {
      recordActivity({
        category: "security",
        title: `${name} may be unlocked`,
        detail: `${by ?? "Someone"} tried to unlock it, and ${reason}`,
        tone: "warn",
      });
    };
    if (lock.interrupted?.action === "unlock") {
      recordMayBeUnlocked(lock.interrupted.by, "the hub restarted before the lock answered");
    }

    return {
      routes(app) {
        app.get("/status", (c) => c.json(lock.getStatus()));

        app.post("/refresh", async (c) => {
          await upstream(() => lock.run("refresh"));
          return c.json(lock.getStatus());
        });

        app.post("/lock", async (c) => {
          const by = getUser(c)?.name ?? null;
          await upstream(() => lock.run("lock", by));
          recordActivity({
            category: "security",
            title: by ? `${name} locked by ${by}` : `${name} locked`,
            tone: "ok",
          });
          return c.json(lock.getStatus());
        });

        app.post("/unlock", async (c) => {
          const user = getUser(c);
          // The hub has already checked that they have control access.
          if (!user) throw new HttpError(403, { message: "Sign in to unlock" });

          await upstream(async () => {
            try {
              await lock.run("unlock", user.name);
            } catch (err) {
              if (err instanceof LockCommandError && err.uncertain) {
                recordMayBeUnlocked(user.name, "the lock did not confirm");
              }
              throw err;
            }
          });
          recordActivity({
            category: "security",
            title: `${name} unlocked by ${user.name}`,
            tone: "warn",
          });
          return c.json(lock.getStatus());
        });
      },
      // The card says these too, so nobody has to be told.
      alerts: () => lock.getAlerts().map((message) => ({ message, quiet: true })),
    };
  },
});
