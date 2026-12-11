/**
 * One retry for database calls that fail before reaching the database.
 *
 * Serverless instances keep pooled sockets between requests. When Neon
 * suspends an idle compute, or an instance is thawed after a long pause, the
 * first query can land on a dead socket or time out while connecting. That
 * error says nothing about the data, and the next attempt opens a fresh
 * connection. On 2026-12-10 a customer's checkout failed this way and only
 * succeeded because they pressed "Betala" again.
 *
 * Only wrap work that is safe to repeat: reads, or writes that are
 * idempotent (checkout is, through its checkoutKey).
 */

/** postgres.js and Node socket codes, plus Postgres connection-class SQLSTATEs. */
const CONNECTION_CODES = new Set([
  "CONNECTION_CLOSED",
  "CONNECTION_ENDED",
  "CONNECTION_DESTROYED",
  "CONNECT_TIMEOUT",
  "ECONNRESET",
  "ECONNREFUSED",
  "EPIPE",
  "ETIMEDOUT",
  "08000",
  "08001",
  "08003",
  "08006",
  "57P01", // admin_shutdown: Neon suspending the compute
  "57P02",
  "57P03", // cannot_connect_now: compute still starting
]);

/** True when the error (or what it wraps, as Drizzle does) is a lost or failed connection. */
export function isConnectionError(err: unknown): boolean {
  let e: unknown = err;
  for (let depth = 0; e && depth < 4; depth++) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === "string" && CONNECTION_CODES.has(code)) return true;
    e = (e as { cause?: unknown }).cause;
  }
  return false;
}

export async function withDbRetry<T>(
  fn: () => Promise<T>,
  opts: { label?: string; delayMs?: number } = {},
): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (!isConnectionError(err)) throw err;
    console.warn(`[db] ${opts.label ?? "query"}: connection lost, retrying once`);
    await new Promise((r) => setTimeout(r, opts.delayMs ?? 250));
    return fn();
  }
}
