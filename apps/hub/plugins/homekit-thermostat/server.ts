import { definePlugin, readBody, z } from "../../server/sdk.js";
import { createHapClient, type PairingData } from "./hap-client.js";
import { ThermostatHistory } from "./history.js";
import { createThermostatTools } from "./mcp-tools.js";
import { HVAC_MODES, Thermostat } from "./thermostat.js";
import type { ThermostatEvent, ThermostatHistoryResponse } from "./types.js";

const REFRESH_INTERVAL_MS = 60_000;
const HISTORY_LIMIT = 100;

export const controlSchema = z
  .object({
    mode: z.enum(HVAC_MODES).optional(),
    targetTempF: z.number().min(50).max(90).optional(),
  })
  .refine(({ mode, targetTempF }) => mode !== undefined || targetTempF !== undefined, {
    message: "mode or targetTempF is required",
  });

function formatDuration(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

function describeThermostatEvent(event: ThermostatEvent): {
  title: string;
  detail?: string;
  tone: "ok" | "muted";
} {
  if (event.kind === "action") {
    if (event.to === "idle") {
      const detail =
        event.ranSeconds !== null
          ? `Ran ${formatDuration(event.ranSeconds)}${event.currentTempF !== null ? ` · ${event.currentTempF}°F` : ""}`
          : event.currentTempF !== null
            ? `${event.currentTempF}°F`
            : undefined;
      return { title: `HVAC stopped ${event.from}`, detail, tone: "muted" };
    }
    return {
      title: `HVAC started ${event.to}`,
      detail: event.currentTempF !== null ? `Currently ${event.currentTempF}°F` : undefined,
      tone: "ok",
    };
  }
  const by = event.source === "hub" ? "Hub" : "Thermostat";
  if (event.kind === "target") {
    return {
      title: `Thermostat target ${event.from}°F → ${event.to}°F`,
      detail: by,
      tone: "muted",
    };
  }
  return { title: `Thermostat mode ${event.from} → ${event.to}`, detail: by, tone: "muted" };
}

export default definePlugin({
  settings: z.strictObject({
    name: z.string().default("Thermostat"),
    host: z.string(),
    port: z.number().default(80),
    deviceId: z.string(),
  }),

  async setup({ settings, store, db, log, events, every, recordActivity }) {
    const pairing = store<PairingData>("pairing").read();
    if (!pairing) throw new Error("Not paired yet, see the plugin's README");

    const history = new ThermostatHistory(
      store("history"),
      log,
      (event) => {
        recordActivity({ category: "home", ...describeThermostatEvent(event) });
      },
      db,
    );
    await history.load();

    const thermostat = new Thermostat({
      name: settings.name,
      history,
      log,
      createClient: () => createHapClient(settings, pairing),
      onHvacStarted: (action) => events.emit("hvac-started", { action }),
      onChange: () => events.emit("invalidate", { topic: "homekit-thermostat" }),
    });
    every(REFRESH_INTERVAL_MS, () => thermostat.refresh());

    return {
      tools: createThermostatTools(thermostat),
      routes(app) {
        app.get("/status", (c) => c.json(thermostat.getStatus()));
        app.post("/control", async (c) =>
          c.json(await thermostat.control(await readBody(c, controlSchema))),
        );
        app.get("/history", async (c) => {
          const rawLimit = c.req.query("limit");
          const parsedLimit = rawLimit ? Number.parseInt(rawLimit, 10) : NaN;
          const limit = Number.isFinite(parsedLimit) ? parsedLimit : HISTORY_LIMIT;
          const history: ThermostatHistoryResponse = {
            events: await thermostat.getHistoryAsync(limit),
          };
          return c.json(history);
        });
      },
      alerts: () => thermostat.getAlerts(),
      stop: () => thermostat.stop(),
    };
  },
});
