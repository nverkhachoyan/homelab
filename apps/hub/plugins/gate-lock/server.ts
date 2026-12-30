import { definePlugin, getUser, HttpError, z } from "../../server/sdk.js";
import { type CommandHistory, GateLock, LockCommandError } from "./gate-lock.js";

const PAGE = "/devices";

export const settingsSchema = z.strictObject({
  name: z.string().default("Gate"),
  /** Shared with the bridge, which acts only on commands signed with it. */
  secret: z.string().min(32),
});

// There are no `tools` on purpose: AI agents and voice assistants must not control the lock.
export default definePlugin({
  settings: settingsSchema,

  setup({ settings, mqtt, log, events, store, recordActivity, pushToEligible }) {
    const { name } = settings;
    const lock = new GateLock({
      ...settings,
      mqtt,
      log,
      store: store<CommandHistory>("commands"),
      onChange: () => events.emit("invalidate", { topic: "gate-lock" }),
    });

    const alertPhones = (title: string, body: string, adminsAlways = false) =>
      void pushToEligible({
        alert: "unlocked",
        title,
        body,
        urgent: true,
        adminsAlways,
        data: { url: PAGE },
      });

    const warnMayBeUnlocked = (by: string | null, reason: string) => {
      const detail = `${by ?? "Someone"} tried to unlock it, and ${reason}`;
      recordActivity({
        category: "security",
        title: `${name} may be unlocked`,
        detail,
        tone: "warn",
      });
      alertPhones(`${name} may be unlocked`, `${detail}. Go and look.`, true);
    };
    if (lock.interrupted?.action === "unlock") {
      warnMayBeUnlocked(lock.interrupted.by, "the hub restarted before the lock answered");
    }

    return {
      routes(app) {
        app.get("/status", (c) => c.json(lock.getStatus()));

        app.post("/refresh", async (c) => {
          await lock.run("refresh");
          return c.json(lock.getStatus());
        });

        app.post("/lock", async (c) => {
          const by = getUser(c)?.name ?? null;
          await lock.run("lock", by);
          recordActivity({
            category: "security",
            title: `${name} locked`,
            detail: by ?? undefined,
            tone: "ok",
          });
          return c.json(lock.getStatus());
        });

        app.post("/unlock", async (c) => {
          const user = getUser(c);
          // The hub has already checked that they have control access.
          if (!user) throw new HttpError(403, { message: "Sign in to unlock" });

          try {
            await lock.run("unlock", user.name);
          } catch (err) {
            if (err instanceof LockCommandError && err.uncertain) {
              warnMayBeUnlocked(user.name, "the lock did not confirm");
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
      phoneAlerts: [
        {
          id: "unlocked",
          title: `${name} unlocked`,
          detail: "Someone unlocked it from the app",
        },
      ],
      alerts: () => lock.getAlerts(),
    };
  },
});
