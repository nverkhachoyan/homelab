import { type Polled, type Setpoint, useSetpoint } from "../../../client/sdk";
import type { ThermostatStatus } from "../types.js";
import { control } from "./api";

export function useTarget({
  data,
  setData,
}: Pick<Polled<ThermostatStatus>, "data" | "setData">): Setpoint {
  return useSetpoint({
    value: data?.targetTempF ?? null,
    min: 50,
    max: 90,
    step: 1,
    send: async (targetTempF) => setData(await control({ targetTempF })),
  });
}
