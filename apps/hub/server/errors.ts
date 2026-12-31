import { DrizzleQueryError } from "drizzle-orm";

export function errorMessage(err: unknown): string {
  if (err instanceof DrizzleQueryError) {
    return err.cause !== undefined ? errorMessage(err.cause) : "database query failed";
  }
  if (err instanceof Error) {
    if (err.message) return err.message;
    const code = (err as { code?: unknown }).code;
    if (typeof code === "string" && code) return code;
    return err.name;
  }
  return String(err);
}
