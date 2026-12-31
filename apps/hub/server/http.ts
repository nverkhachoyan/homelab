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

export function readQuery<Schema extends z.ZodType>(c: Context, schema: Schema): z.output<Schema> {
  const result = schema.safeParse(c.req.query());
  if (!result.success) throw new HTTPException(400, { message: z.prettifyError(result.error) });
  return result.data;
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
