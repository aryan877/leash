import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "drizzle-kit";

const root = resolve(__dirname, "../..");
if (!process.env.LEASH_DATABASE_URL && existsSync(resolve(root, ".env.local"))) {
  process.loadEnvFile(resolve(root, ".env.local"));
}

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/schema/index.ts",
  out: "./drizzle",
  casing: "snake_case",
  dbCredentials: {
    url: process.env.LEASH_DATABASE_URL ?? "postgres://leash:leash-local@localhost:5462/leash",
  },
  strict: true,
  verbose: true,
});
