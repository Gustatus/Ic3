/**
 * Postgres connection.
 *
 * One pool per server instance, cached on globalThis so Next's dev-mode hot
 * reload does not open a new pool on every edit. `prepare: false` keeps the
 * connection compatible with a pooled (PgBouncer) URL, which is what a
 * serverless deployment should use.
 *
 * Server-only. Never import from a client component.
 */
import "server-only";

import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import * as schema from "./schema";

export type Db = PostgresJsDatabase<typeof schema>;
/** The handle passed into a transaction callback. */
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
/** Either — domain functions accept both so they compose inside transactions. */
export type DbOrTx = Db | Tx;

const url = process.env.DATABASE_URL;

export const isDbConfigured = Boolean(url);

type Cache = { sql?: ReturnType<typeof postgres>; db?: Db };
const cache = globalThis as unknown as { __ic3db?: Cache };

function create(): Cache {
  if (!url) {
    throw new Error(
      "DATABASE_URL saknas — butikens egen databas är inte konfigurerad.",
    );
  }
  const local = /localhost|127\.0\.0\.1/.test(url);
  const sql = postgres(url, {
    max: local ? 5 : 3,
    idle_timeout: 20,
    connect_timeout: 10,
    prepare: false,
    ssl: local ? false : "require",
    onnotice: () => {},
  });
  return { sql, db: drizzle(sql, { schema }) };
}

export function getDb(): Db {
  if (!cache.__ic3db?.db) cache.__ic3db = create();
  return cache.__ic3db.db!;
}

/** Close the pool — used by scripts and tests so the process can exit. */
export async function closeDb(): Promise<void> {
  const sql = cache.__ic3db?.sql;
  cache.__ic3db = undefined;
  if (sql) await sql.end({ timeout: 5 });
}

export { schema };
