import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { errorMessage } from "./errors.js";
import { createLogger } from "./logger.js";
import type { AuthUser } from "./types.js";

const log = createLogger("http");

export async function readBody<Schema extends z.ZodType>(
  c: Context,
  schema: Schema,
): Promise<z.output<Schema>> {
  const result = schema.safeParse(await c.req.json().catch(() => null));
  if (!result.success) throw new HTTPException(400, { message: z.prettifyError(result.error) });
  return result.data;
}

export function optionalQuery<Schema extends z.ZodType>(schema: Schema) {
  return z.preprocess(
    (value) => (value === undefined || value === "" ? undefined : value),
    schema.optional(),
  );
}

export function readQuery<Schema extends z.ZodType>(c: Context, schema: Schema): z.output<Schema> {
  const result = schema.safeParse(c.req.query());
  if (!result.success) throw new HTTPException(400, { message: z.prettifyError(result.error) });
  return result.data;
}

/** Runs a device or upstream call, surfacing failures as HTTP 502 while preserving explicit HttpErrors. */
export async function upstream<T>(fn: () => Promise<T> | T): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof HTTPException) throw err;
    throw new HTTPException(502, { message: errorMessage(err) });
  }
}

export function errorResponse(err: Error, c: Context): Response {
  if (err instanceof HTTPException) {
    return c.json({ error: errorMessage(err) }, err.status);
  }
  log.error(`unhandled error on ${c.req.method} ${c.req.path}: ${errorMessage(err)}`);
  return c.json({ error: "internal server error" }, 500);
}

/** The signed-in person behind a request. API tokens have none. */
export function getUser(c: Context): AuthUser | undefined {
  return c.get("user") as AuthUser | undefined;
}
