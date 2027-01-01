import { defineTool, type McpTool, z } from "../../server/sdk.js";
import { HVAC_MODES, type Thermostat } from "./thermostat.js";

export function createThermostatTools(
  thermostat: Pick<Thermostat, "getStatus" | "control">,
): McpTool[] {
  return [
    defineTool({
      name: "get_thermostat",
      description: "Get the thermostat's current temperature, target, mode and activity.",
      access: "read",
      inputSchema: z.object({}),
      async run() {
        return JSON.stringify(thermostat.getStatus());
      },
    }),
    defineTool({
      name: "set_thermostat",
      description: "Set the thermostat's mode, target temperature, or both.",
      access: "control",
      inputSchema: z
        .strictObject({
          mode: z.enum(HVAC_MODES).optional().describe("HVAC mode."),
          targetTempF: z
            .number()
            .min(50)
            .max(90)
            .optional()
            .describe("Target temperature in degrees Fahrenheit."),
        })
        .refine(({ mode, targetTempF }) => mode !== undefined || targetTempF !== undefined, {
          message: "mode or targetTempF is required",
        }),
      async run({ mode, targetTempF }) {
        return JSON.stringify(await thermostat.control({ mode, targetTempF }));
      },
    }),
  ];
}
