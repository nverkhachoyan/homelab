import https from "node:https";
import { getDeviceHttpsAgent } from "./certs.js";

const TIMEOUT_MS = 8_000;
const DEFAULT_MAX_RESPONSE_BYTES = 5 * 1024 * 1024;

export class HttpStatusError extends Error {
  constructor(readonly status: number) {
    super(`HTTP ${status}`);
  }
}

export interface LocalHttpsOptions {
  certificateName: string;
  headers?: Record<string, string>;
  maxBytes?: number;
}

export function getLocalJson<T>(url: URL, options: LocalHttpsOptions): Promise<T> {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
  return new Promise((resolve, reject) => {
    const request = https.get(
      url,
      {
        headers: { Accept: "application/json", ...options.headers },
        servername: options.certificateName,
        agent: getDeviceHttpsAgent(),
        allowPartialTrustChain: true,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
      async (response) => {
        try {
          if (response.statusCode !== 200) {
            response.resume();
            throw new HttpStatusError(response.statusCode ?? 0);
          }
          const chunks: Buffer[] = [];
          let totalBytes = 0;
          for await (const chunk of response) {
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            totalBytes += buf.length;
            if (totalBytes > maxBytes) {
              request.destroy();
              throw new Error(`response exceeded ${maxBytes} bytes`);
            }
            chunks.push(buf);
          }
          resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")) as T);
        } catch (err) {
          reject(err);
        }
      },
    );
    request.on("error", reject);
  });
}
