import type { DiffuserOverview, DiffuserStatus } from "../types.js";

export function describeOil({ oilPercent, isLowOnOil }: DiffuserStatus): {
  detail?: string;
  detailColor?: "warn";
} {
  if (oilPercent === null) return {};
  return isLowOnOil
    ? { detail: `Oil is low (${oilPercent}%)`, detailColor: "warn" }
    : { detail: `Oil ${oilPercent}%` };
}

/** Such as "1 h 30 min". */
export function formatDuration(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const parts = [
    hours && `${hours} h`,
    minutes && `${minutes} min`,
    seconds % 60 && `${seconds % 60} sec`,
  ];
  return parts.filter(Boolean).join(" ");
}

export const describeAutomation = ({
  enabled,
  burstSeconds,
}: DiffuserOverview["automation"]): string =>
  enabled ? `On, ${formatDuration(burstSeconds)}` : "Off";
