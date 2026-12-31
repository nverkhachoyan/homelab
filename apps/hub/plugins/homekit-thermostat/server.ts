import { definePlugin, readBody, readQuery, upstream, z } from "../../server/sdk.js";
import { createHapClient, type PairingData } from "./hap-client.js";
import { ThermostatHistory } from "./history.js";
import { createThermostatTools } from "./mcp-tools.js";
import { HVAC_MODES, Thermostat } from "./thermostat.js";
import type { ThermostatEvent, ThermostatHistoryResponse } from "./types.js";

const REFRESH_INTERVAL_MS = 60_000;
const HISTORY_LIMIT = 100;

const historyQuerySchema = z.object({
  limit: z.preprocess(
    (value) => (value === undefined || value === "" ? undefined : value),
    z.coerce.number().int().min(1).default(HISTORY_LIMIT),
  ),
});

export const controlSchema = z
  .object({
    mode: z.enum(HVAC_MODES).optional(),
    targetTempF: z.number().min(50).max(90).optional(),
  })
  .refine(({ mode, targetTempF }) => mode !== undefined || targetTempF !== undefined, {
    message: "mode or targetTempF is required",
  });

function formatDuration(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60));
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

const ACTIONS = { heating: "Heating", cooling: "Cooling", idle: "The thermostat" };
const MODES = {
  off: "turned off",
  heat: "set to heat",
  cool: "set to cool",
  auto: "set to auto",
};

export function describeThermostatEvent(event: ThermostatEvent): {
  title: string;
  detail?: string;
  tone: "ok" | "muted";
} {
  if (event.kind === "action") {
    const detail = event.currentTempF === null ? undefined : `${event.currentTempF}° inside`;
    if (event.to !== "idle") return { title: `${ACTIONS[event.to]} started`, detail, tone: "ok" };
    const title =
      event.ranSeconds === null
        ? `${ACTIONS[event.from]} stopped`
        : `${ACTIONS[event.from]} ran for ${formatDuration(event.ranSeconds)}`;
    return { title, detail, tone: "muted" };
  }
  const detail = event.source === "hub" ? "From the app" : "At the thermostat";
  const title =
    event.kind === "target" ? `Thermostat set to ${event.to}°` : `Thermostat ${MODES[event.to]}`;
  return { title, detail, tone: "muted" };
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
        app.post("/control", async (c) => {
          const request = await readBody(c, controlSchema);
          return c.json(await upstream(() => thermostat.control(request)));
        });
        app.get("/history", async (c) => {
          const { limit } = readQuery(c, historyQuerySchema);
          const history: ThermostatHistoryResponse = {
            events: await thermostat.getHistoryAsync(limit),
          };
          return c.json(history);
        });
      },
      alerts: () => thermostat.getAlerts(),
      stop: async () => {
        thermostat.stop();
        await history.flush();
      },
    };
  },
});
