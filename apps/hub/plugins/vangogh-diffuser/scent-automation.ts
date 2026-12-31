import type { Store } from "../../server/sdk.js";
import type { DiffuserStatus, ScentAutomationConfig } from "./types.js";

const LOW_GRADE_THRESHOLD = 3;

const DEFAULTS: ScentAutomationConfig = {
  enabled: true,
  burstSeconds: 180,
  cooldownMinutes: 45,
  stopWhenHvacStops: true,
  activeHoursEnabled: false,
  activeHoursStart: "07:00",
  activeHoursEnd: "22:30",
  lastTriggeredAt: null,
  lastTriggerReason: null,
};

export interface ScentTriggerContext {
  automation: ScentAutomationConfig;
  bridgeOnline: boolean;
  burstPending: boolean;
  nowMs: number;
}

function parseMinutes(value: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function isWithinTimeWindow(
  now: Date,
  start: string,
  end: string,
  inclusiveEnd = false,
): boolean {
  const startMin = parseMinutes(start);
  const endMin = parseMinutes(end);
  if (startMin === null || endMin === null || startMin === endMin) return true;
  const current = now.getHours() * 60 + now.getMinutes();
  if (startMin < endMin) {
    return current >= startMin && (inclusiveEnd ? current <= endMin : current < endMin);
  }
  return current >= startMin || (inclusiveEnd ? current <= endMin : current < endMin);
}

export function findSkipReason(context: ScentTriggerContext): string | null {
  const { automation, bridgeOnline, burstPending, nowMs } = context;
  if (!automation.enabled) return "auto-scent is disabled";
  if (
    automation.activeHoursEnabled &&
    !isWithinTimeWindow(new Date(nowMs), automation.activeHoursStart, automation.activeHoursEnd)
  ) {
    return `outside active hours (${automation.activeHoursStart}–${automation.activeHoursEnd})`;
  }
  if (burstPending) return "a burst is already pending";
  if (automation.lastTriggeredAt) {
    const cooldownEndsMs =
      Date.parse(automation.lastTriggeredAt) + automation.cooldownMinutes * 60_000;
    if (nowMs < cooldownEndsMs) {
      return `cooldown (${Math.ceil((cooldownEndsMs - nowMs) / 60_000)}m left)`;
    }
  }
  if (!bridgeOnline) return "the BLE bridge is offline";
  return null;
}

export function findDeviceWarnings(
  diffuser: Pick<DiffuserStatus, "online" | "fan" | "deviceMode" | "grade" | "schedules">,
  automation: Pick<ScentAutomationConfig, "enabled">,
  now: Date = new Date(),
): string[] {
  if (!diffuser.online || !automation.enabled) return [];
  const warnings: string[] = [];

  if (diffuser.fan === false) {
    warnings.push("The diffuser's internal fan is off, so scent won't disperse well.");
  }

  if (diffuser.deviceMode === "schedule") {
    const enabled = diffuser.schedules.filter((slot) => slot.enabled && slot.days.length > 0);
    if (enabled.length === 0) {
      warnings.push(
        "The diffuser is in Schedule mode with no active schedules, so it won't spray.",
      );
    } else {
      const today = now.getDay();
      const matching = enabled.filter(
        (slot) =>
          slot.days.includes(today) &&
          isWithinTimeWindow(now, slot.start, slot.end, slot.end === "23:59"),
      );
      if (matching.length === 0) {
        warnings.push("The diffuser's onboard schedule is blocking sprays right now.");
      } else {
        const highestGrade = Math.max(...matching.map((slot) => slot.grade));
        if (highestGrade <= LOW_GRADE_THRESHOLD) {
          warnings.push(
            `The diffuser's strength is very low (Grade ${highestGrade}), so short bursts barely spray.`,
          );
        }
      }
    }
  } else if (diffuser.deviceMode === "24h" && diffuser.grade !== null) {
    if (diffuser.grade <= LOW_GRADE_THRESHOLD) {
      warnings.push(
        `The diffuser's strength is set to Grade ${diffuser.grade}, so short bursts barely spray.`,
      );
    }
  }

  return warnings;
}

export type ScentAutomationPatch = Partial<
  Pick<
    ScentAutomationConfig,
    | "enabled"
    | "burstSeconds"
    | "cooldownMinutes"
    | "stopWhenHvacStops"
    | "activeHoursEnabled"
    | "activeHoursStart"
    | "activeHoursEnd"
  >
>;

export class ScentAutomation {
  private config: ScentAutomationConfig;

  constructor(private readonly store: Store<Partial<ScentAutomationConfig>>) {
    this.config = { ...DEFAULTS, ...store.read() };
  }

  get(): ScentAutomationConfig {
    return { ...this.config };
  }

  update(patch: ScentAutomationPatch): ScentAutomationConfig {
    return this.save({ ...this.config, ...patch });
  }

  recordTrigger(reason: string): void {
    this.save({
      ...this.config,
      lastTriggeredAt: new Date().toISOString(),
      lastTriggerReason: reason,
    });
  }

  private save(next: ScentAutomationConfig): ScentAutomationConfig {
    this.config = next;
    this.store.write(next);
    return this.get();
  }
}
