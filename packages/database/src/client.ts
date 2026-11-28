import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { requireEnv } from "./env";
import * as schema from "./schema";

export type Database = PostgresJsDatabase<typeof schema>;

const cache = globalThis as unknown as { __leashDb?: { db: Database; sql: postgres.Sql } };

/** A new client. Most code should use `db`, which reuses one pool per process (and across HMR). */
export function createDatabase(url = requireEnv("LEASH_DATABASE_URL"), max = 10) {
  const sql = postgres(url, { max, prepare: false, onnotice: () => {} });
  return { db: drizzle(sql, { schema, casing: "snake_case" }), sql };
}

function shared() {
  cache.__leashDb ??= createDatabase();
  return cache.__leashDb;
}

/** Lazily connected, typed Drizzle client for LEASH_DATABASE_URL. */
export const db: Database = new Proxy({} as Database, {
  get(_target, prop) {
    const value = Reflect.get(shared().db, prop);
    return typeof value === "function" ? value.bind(shared().db) : value;
  },
});

export async function closeDatabase() {
  const current = cache.__leashDb;
  cache.__leashDb = undefined;
  await current?.sql.end({ timeout: 5 });
}
