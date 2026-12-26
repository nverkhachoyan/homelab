import net from "node:net";

export const UPSD_PORT = 3493;

const TIMEOUT_MS = 5_000;
const MAX_RESPONSE_LENGTH = 256 * 1024;

export type UpsVariables = Record<string, string>;

export interface UpsdTarget {
  host: string;
  port: number;
  upsName: string;
}

/** Reads the answer to `LIST VAR`, and throws on an `ERR` line or an incomplete list. */
export function parseUpsdResponse(response: string, upsName: string): UpsVariables {
  const variables: UpsVariables = {};
  let started = false;
  // The piece after the last newline is not a complete line.
  for (const line of response.split("\n").slice(0, -1)) {
    const text = line.replace(/\r$/, "");
    if (text === "ERR" || text.startsWith("ERR ")) {
      throw new Error(`upsd error: ${text.slice(4) || "unknown"}`);
    }
    if (text === `BEGIN LIST VAR ${upsName}`) {
      started = true;
    } else if (started && text === `END LIST VAR ${upsName}`) {
      return variables;
    } else if (started) {
      const match = /^VAR (\S+) (\S+) "((?:[^"\\]|\\.)*)"$/.exec(text);
      if (!match || match[1] !== upsName) throw new Error(`Malformed upsd line: ${text}`);
      variables[match[2]] = match[3].replace(/\\(.)/g, "$1");
    }
  }
  throw new Error("Incomplete response from upsd");
}

function isFinished(response: string, upsName: string): boolean {
  const end = `END LIST VAR ${upsName}`;
  return response
    .split("\n")
    .slice(0, -1)
    .some((line) => line.startsWith("ERR") || line.replace(/\r$/, "") === end);
}

export function queryUpsd({ host, port, upsName }: UpsdTarget): Promise<UpsVariables> {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    let response = "";
    let settled = false;

    const settle = (failure?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        if (failure) throw failure;
        const variables = parseUpsdResponse(response, upsName);
        socket.end("LOGOUT\n");
        setTimeout(() => socket.destroy(), 500).unref();
        resolve(variables);
      } catch (err) {
        socket.destroy();
        reject(err);
      }
    };
    // A deadline for the whole exchange, which a slowly trickling answer cannot extend.
    const timer = setTimeout(() => settle(new Error("Timed out waiting for upsd")), TIMEOUT_MS);

    socket.setEncoding("utf8");
    socket.on("connect", () => socket.write(`LIST VAR ${upsName}\n`));
    socket.on("data", (chunk) => {
      if (settled) return;
      response += chunk;
      if (response.length > MAX_RESPONSE_LENGTH) settle(new Error("Response from upsd too long"));
      else if (isFinished(response, upsName)) settle();
    });
    socket.on("error", (err) => settle(err));
    socket.on("close", () => settle());
  });
}
