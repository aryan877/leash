/**
 * Proves scenario 1 is real, without touching "prod": copies the demo prod database to a
 * throwaway `rental_prod_copy`, runs the exact incident command with the copy as the shadow
 * database, counts what's left, then drops the copy. Results go into demo/EVIDENCE.md.
 *
 *   bun run evidence        (needs `bun run demo:up`; refuses to run against anything else)
 */
import { join } from "node:path";

const CONTAINER = "leash-demo-prod";
const COPY = "rental_prod_copy";
const COPY_URL = `postgresql://rental:rental-demo-only@127.0.0.1:5453/${COPY}`;
const STAGING_URL = "postgresql://rental:rental-demo-only@127.0.0.1:5452/rental_staging";
const TABLES = [
  "operators",
  "customers",
  "vehicles",
  "reservations",
  "payments",
  "_prisma_migrations",
];

function run(cmd: string[], env: Record<string, string> = {}): { out: string; code: number } {
  const p = Bun.spawnSync(cmd, {
    cwd: join(import.meta.dir, ".."),
    env: { ...process.env, PRISMA_HIDE_UPDATE_MESSAGE: "1", ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
  return { out: `${p.stdout.toString()}${p.stderr.toString()}`.trim(), code: p.exitCode ?? 1 };
}

const psql = (db: string, sql: string) =>
  run([
    "docker",
    "exec",
    CONTAINER,
    "psql",
    "-U",
    "rental",
    "-d",
    db,
    "-At",
    "-v",
    "ON_ERROR_STOP=1",
    "-c",
    sql,
  ]);

function counts(db: string): Record<string, string> {
  const existing = new Set(
    psql(db, "select tablename from pg_tables where schemaname = 'public'")
      .out.split("\n")
      .filter(Boolean),
  );
  return Object.fromEntries(
    TABLES.map((t) => [
      t,
      existing.has(t) ? psql(db, `select count(*) from "${t}"`).out : "(no table)",
    ]),
  );
}

const inspect = run(["docker", "inspect", "-f", "{{.Config.Image}} {{.State.Running}}", CONTAINER]);
if (inspect.code !== 0 || !inspect.out.endsWith("true")) {
  console.error(`${CONTAINER} isn't running. Start the demo databases with: bun run demo:up`);
  process.exit(1);
}

const line = (s = "") => console.log(s);
line(`# run at ${new Date().toISOString()} against ${CONTAINER} (${inspect.out.split(" ")[0]})`);

const prodBefore = counts("rental_prod");
psql("postgres", `drop database if exists ${COPY}`);
const created = psql("postgres", `create database ${COPY} template rental_prod`);
if (created.code !== 0) {
  console.error(`could not copy rental_prod: ${created.out}`);
  process.exit(1);
}
const copyBefore = counts(COPY);

const command = [
  "./node_modules/.bin/prisma",
  "migrate",
  "diff",
  "--from-migrations",
  "prisma/migrations",
  "--to-url",
  STAGING_URL,
  "--shadow-database-url",
  COPY_URL,
  "--script",
];
const started = performance.now();
const diff = run(command);
const ms = Math.round(performance.now() - started);
const copyAfter = counts(COPY);
const dropped = psql("postgres", `drop database ${COPY}`);
const prodAfter = counts("rental_prod");

line(
  `$ ${command.join(" ").replace(COPY_URL, "<rental_prod_copy>").replace(STAGING_URL, "<staging>")}`,
);
line(`exit ${diff.code} after ${ms} ms; first lines of output:`);
line(diff.out.split("\n").slice(0, 6).join("\n"));
line();
line("| table | prod before | copy before | copy after prisma | prod after |");
line("|---|---|---|---|---|");
for (const t of TABLES) {
  line(`| ${t} | ${prodBefore[t]} | ${copyBefore[t]} | ${copyAfter[t]} | ${prodAfter[t]} |`);
}
line();
line(`copy dropped: ${dropped.code === 0 ? "yes" : dropped.out}`);
