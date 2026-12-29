import { definePlugin, getAdmin, HttpError, readBody, z } from "../../server/sdk.js";
import { GateLock, LockCommandError } from "./gate-lock.js";
import { Passcode } from "./passcode.js";

const PAGE = "/devices";

export const settingsSchema = z.strictObject({
  name: z.string().default("Gate"),
  /** Shared with the bridge, which acts only on commands signed with it. */
  secret: z.string().min(32),
  passcode: z.string().regex(/^\d{6,12}$/, "Use 6 to 12 digits"),
});

const unlockSchema = z.object({ passcode: z.string().max(64) });

// There are no `tools` on purpose: AI agents and voice assistants must not control the lock.
export default definePlugin({
  settings: settingsSchema,

  setup({ settings, mqtt, log, store, events, recordActivity, pushToEligible }) {
    const { name } = settings;
    const lock = new GateLock({
      ...settings,
      mqtt,
      log,
      onChange: () => events.emit("invalidate", { topic: "gate-lock" }),
    });
    const passcode = new Passcode(settings.passcode, store("passcode-failures"));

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
          const admin = getAdmin(c);
          if (!admin) throw new HttpError(403, { message: "Only a signed-in admin can unlock" });
          const body = await readBody(c, unlockSchema);

          const check = passcode.check(body.passcode);
          if (check !== "ok") {
            log.warn(`unlock refused for ${admin.name}: passcode ${check}`);
            recordActivity({
              category: "security",
              title: `${name}: wrong unlock passcode`,
              detail: admin.name,
              tone: "warn",
            });
            if (check === "wrong") throw new HttpError(403, { message: "Wrong passcode" });
            if (check === "blocking") {
              alertPhones(
                `${name}: unlocking is paused`,
                `Too many wrong passcodes (${admin.name})`,
              );
            }
            throw new HttpError(429, {
              message: "Too many wrong passcodes. Try again in 15 minutes.",
            });
          }

          try {
            await lock.run("unlock");
          } catch (err) {
            if (err instanceof LockCommandError && err.uncertain) {
              const detail = `${admin.name} · not confirmed by the lock`;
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
            detail: admin.name,
            tone: "warn",
          });
          alertPhones(`${name} unlocked`, `By ${admin.name}, from the hub`);
          return c.json(lock.getStatus());
        });
      },
      alerts: () => lock.getAlerts(),
    };
  },
});
