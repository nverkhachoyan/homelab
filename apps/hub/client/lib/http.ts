import { errorMessage } from "./format.ts";

const GET_TIMEOUT_MS = 15_000;

export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export interface Connection {
  baseUrl: string;
  token: string | null;
  credentials: RequestCredentials;
}

export function authHeaders({ token }: Pick<Connection, "token">): Record<string, string> {
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export interface RequestOptions {
  body?: unknown;
  timeoutMs?: number;
}

export async function sendRequest<T>(
  { baseUrl, token, credentials }: Connection,
  method: string,
  path: string,
  { body, timeoutMs = method === "GET" ? GET_TIMEOUT_MS : undefined }: RequestOptions = {},
): Promise<T> {
  // React Native has no AbortSignal.timeout.
  const controller = new AbortController();
  const timer =
    timeoutMs === undefined ? undefined : setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      credentials,
      headers: {
        "Content-Type": "application/json",
        ...authHeaders({ token }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    const data = (await response.json().catch((err: unknown) => {
      if (controller.signal.aborted) throw err;
      return {};
    })) as { error?: string } & T;
    if (!response.ok) {
      throw new ApiError(data.error || `Request failed (HTTP ${response.status})`, response.status);
    }
    return data;
  } catch (err) {
    if (controller.signal.aborted) throw new Error("The hub took too long to answer");
    if (err instanceof ApiError) throw err;
    throw new Error(errorMessage(err, "Network request failed"));
  } finally {
    clearTimeout(timer);
  }
}
