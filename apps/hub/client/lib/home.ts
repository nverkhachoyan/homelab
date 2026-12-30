import type { HubStatus } from "../../server/types.js";

/** Where a plugin may put something on the Overview. */
export type HomePlace =
  "camera" | "gate" | "climate" | "scent" | "lights" | "blinds" | "energy" | "tasks";

export interface HomeRow {
  id: string;
  /** `card` puts its pieces into one card, and `halves` next to each other. */
  kind: "card" | "halves" | "wide";
  places: HomePlace[];
}

/** The order never changes, so that nothing moves away under a thumb. */
const ROWS: HomeRow[] = [
  { id: "door", kind: "card", places: ["camera", "gate"] },
  { id: "rooms", kind: "halves", places: ["climate", "scent", "lights", "blinds"] },
  { id: "energy", kind: "wide", places: ["energy"] },
  { id: "tasks", kind: "wide", places: ["tasks"] },
];

/** The rows of the Overview, without the places that nothing was offered for. */
export function arrangeHome(offered: ReadonlySet<HomePlace>): HomeRow[] {
  return ROWS.map((row) => ({
    ...row,
    places: row.places.filter((place) => offered.has(place)),
  })).filter(({ places }) => places.length > 0);
}

export interface Problem {
  /** The plugin it is about, or "system" for the hub itself. */
  plugin: string;
  message: string;
  tone: "warn" | "err";
}

type Status = Pick<HubStatus, "plugins" | "alerts" | "mqttConnected">;

/** Everything that needs a look, each once, with what is broken first. */
export function listProblems(
  { plugins, alerts, mqttConnected }: Status,
  labelOf: (plugin: string) => string,
): Problem[] {
  const alerted = new Set(alerts.map(({ plugin }) => plugin));
  const problems: Problem[] = alerts.map(({ plugin, message, urgent }) => ({
    plugin,
    message,
    tone: urgent ? "err" : "warn",
  }));
  for (const { id, error, pill } of plugins) {
    if (error) {
      problems.push({ plugin: id, message: `${labelOf(id)} did not start.`, tone: "err" });
    } else if (pill && (pill.tone === "warn" || pill.tone === "err") && !alerted.has(id)) {
      problems.push({ plugin: id, message: pill.text, tone: pill.tone });
    }
  }
  if (mqttConnected === false) {
    problems.push({ plugin: "system", message: "MQTT is offline.", tone: "err" });
  }
  return [
    ...problems.filter(({ tone }) => tone === "err"),
    ...problems.filter(({ tone }) => tone === "warn"),
  ];
}
