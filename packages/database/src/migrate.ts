/** Applies ./drizzle migrations to LEASH_DATABASE_URL:  bun packages/database/src/migrate.ts */
import { resolve } from "node:path";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { createDatabase } from "./client";

const { db, sql } = createDatabase(undefined, 1);
const folder = resolve(import.meta.dir, "../drizzle");
await migrate(db, { migrationsFolder: folder });
console.log(`migrations applied from ${folder}`);
await sql.end();
