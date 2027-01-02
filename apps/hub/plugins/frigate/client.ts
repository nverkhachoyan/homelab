import http, { type IncomingMessage } from "node:http";
import https from "node:https";
import { text } from "node:stream/consumers";
import { HTTPException } from "hono/http-exception";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { errorMessage, getDeviceHttpsAgent } from "../../server/sdk.js";

const TIMEOUT_MS = 15_000;

export interface FrigateClientOptions {
  url: string;
  username?: string;
  password?: string;
  certificateName?: string;
  timeoutMs?: number;
}

export interface OpenOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  signal?: AbortSignal;
}

class TimeoutError extends Error {}

function gatewayError(err: unknown): HTTPException {
  if (err instanceof HTTPException) return err;
  return err instanceof TimeoutError
    ? new HTTPException(504, { message: "Frigate took too long to answer" })
    : new HTTPException(502, { message: `Could not reach Frigate: ${errorMessage(err)}` });
}

function statusError(status: number): HTTPException {
  // The dashboard takes a 401 as its own session having ended.
  if (status === 401 || status === 403) {
    return new HTTPException(502, { message: "Frigate denied the hub access" });
  }
  if (status === 404) return new HTTPException(404, { message: "Frigate does not have this" });
  if (status >= 400 && status < 500) {
    return new HTTPException(status as ContentfulStatusCode, {
      message: `Frigate rejected the request (HTTP ${status})`,
    });
  }
  const gatewayStatus = status === 504 ? 504 : 502;
  return new HTTPException(gatewayStatus, { message: `Frigate failed (HTTP ${status})` });
}

export class FrigateClient {
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private cookie?: string;
  private signingIn?: Promise<void>;

  constructor(private readonly options: FrigateClientOptions) {
    this.baseUrl = options.url.replace(/\/+$/, "");
    this.timeoutMs = options.timeoutMs ?? TIMEOUT_MS;
  }

  resolve(target: string): URL {
    return new URL(`${this.baseUrl}${target}`);
  }

  /** Resolves once Frigate has answered successfully. The caller has to read or destroy the body. */
  async open(target: string, options: OpenOptions = {}): Promise<IncomingMessage> {
    try {
      const { cookie } = this;
      let response = await this.send(target, options);
      if (response.statusCode === 401 && this.options.username) {
        response.destroy();
        if (this.cookie === cookie) await this.signIn();
        response = await this.send(target, options);
      }
      const status = response.statusCode ?? 0;
      if (status >= 200 && status < 300) return response;
      response.destroy();
      throw statusError(status);
    } catch (err) {
      throw gatewayError(err);
    }
  }

  async getText(target: string, options?: OpenOptions): Promise<string> {
    const response = await this.open(target, options);
    const timer = setTimeout(() => response.destroy(new TimeoutError()), this.timeoutMs);
    try {
      return await text(response);
    } catch (err) {
      throw gatewayError(err);
    } finally {
      clearTimeout(timer);
    }
  }

  /** The whole body, or null if it is longer than `maxBytes`. */
  async getBytes(target: string, maxBytes: number, signal?: AbortSignal): Promise<Buffer | null> {
    const response = await this.open(target, { signal });
    if (Number(response.headers["content-length"]) > maxBytes) {
      response.destroy();
      return null;
    }
    const timer = setTimeout(() => response.destroy(new TimeoutError()), this.timeoutMs);
    try {
      const chunks: Buffer[] = [];
      let size = 0;
      // Leaving the loop early destroys the response, so no more of it is downloaded.
      for await (const chunk of response as AsyncIterable<Buffer>) {
        size += chunk.length;
        if (size > maxBytes) return null;
        chunks.push(chunk);
      }
      return Buffer.concat(chunks, size);
    } catch (err) {
      throw gatewayError(err);
    } finally {
      clearTimeout(timer);
    }
  }

  async getJson(target: string, signal?: AbortSignal): Promise<unknown> {
    const body = await this.getText(target, { signal });
    try {
      return JSON.parse(body);
    } catch {
      throw new HTTPException(502, { message: "Frigate sent an invalid answer" });
    }
  }

  private signIn(): Promise<void> {
    this.signingIn ??= this.requestCookie().finally(() => {
      this.signingIn = undefined;
    });
    return this.signingIn;
  }

  private async requestCookie(): Promise<void> {
    const { username: user, password } = this.options;
    const response = await this.send("/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ user, password }),
    });
    response.destroy();
    const cookies = response.headers["set-cookie"]?.map((cookie) => cookie.split(";")[0]);
    if (response.statusCode !== 200 || !cookies?.length) {
      throw new HTTPException(502, {
        message: `Frigate rejected the hub's sign-in (HTTP ${response.statusCode})`,
      });
    }
    this.cookie = cookies.join("; ");
  }

  private send(
    target: string,
    { method = "GET", headers, body, signal }: OpenOptions,
  ): Promise<IncomingMessage> {
    const url = this.resolve(target);
    const options: https.RequestOptions = {
      method,
      signal,
      headers: {
        ...headers,
        ...(body === undefined ? {} : { "Content-Length": Buffer.byteLength(body) }),
        ...(this.cookie ? { Cookie: this.cookie } : {}),
      },
    };
    return new Promise((resolve, reject) => {
      const onResponse = (response: IncomingMessage) => {
        clearTimeout(timer);
        resolve(response);
      };
      const agent = getDeviceHttpsAgent();
      const request =
        url.protocol === "https:"
          ? https.request(
              url,
              {
                ...options,
                servername: this.options.certificateName,
                agent,
                allowPartialTrustChain: true,
              },
              onResponse,
            )
          : http.request(url, options, onResponse);
      const timer = setTimeout(() => request.destroy(new TimeoutError()), this.timeoutMs);
      request.on("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
      request.end(body);
    });
  }
}
