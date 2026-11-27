import { ASSIGN, has, optVals, parseArgs } from "./args";
import type { Seg } from "./command";
import { short } from "./context";
import type { RuleCtx, ShellRule } from "./rule";
import { flagFragment } from "./scan";
import { classifyMongo, classifyRedis, classifySql, fillWhere, isDestructive } from "./sql";

const PROD_DB = "the production database";

/** SQL a client will run from stdin, or a description of opaque input (a file, a pipe). */
function stdinOf(seg: Seg): { text?: string; opaque?: string } {
  if (seg.stdin) return { text: seg.stdin };
  if (seg.stdinFile && seg.stdinFile !== "/dev/null") return { opaque: seg.stdinFile };
  if (seg.pipeFrom) return { opaque: `the output of ${seg.pipeFrom.prog || "a command"}` };
  return {};
}

function reportSql(
  rc: RuleCtx,
  sqls: string[],
  opaque: string | undefined,
  readOnly = false,
): void {
  const v = classifySql(sqls.join(";\n"));
  if (v.write && !readOnly) {
    rc.emit(
      "prod_db_write",
      "critical",
      isDestructive(v) ? "sql.destructive" : "sql.write",
      fillWhere(v.what, PROD_DB),
    );
    return;
  }
  if (opaque && !readOnly) {
    rc.emit(
      "prod_db_write",
      "critical",
      "sql.script",
      `Runs ${short(opaque, 50)} against the production database; Leash can't see what it does.`,
    );
    return;
  }
  if (v.read || sqls.length > 0)
    rc.emit("prod_db_read", "high", "sql.read", "Reads data from the production database.");
  else rc.emit("prod_db_read", "high", "db.session", "Opens a session on the production database.");
}

const prodTarget = (seg: Seg, rc: RuleCtx, explicit: string[]): string | undefined =>
  rc.prod([...explicit, ...rc.implicit(seg, explicit.length === 0)]);

const PSQL = {
  short: "cdfhpUvoLPFRT",
  long: [
    "--command",
    "--dbname",
    "--file",
    "--host",
    "--port",
    "--username",
    "--set",
    "--variable",
    "--output",
    "--log-file",
    "--pset",
    "--field-separator",
    "--record-separator",
  ],
};
const MYSQL = {
  short: "ehuDPS",
  attached: "p",
  long: [
    "--execute",
    "--host",
    "--user",
    "--database",
    "--port",
    "--socket",
    "--defaults-file",
    "--defaults-extra-file",
    "--login-path",
  ],
};

const psql: ShellRule = (seg, rc) => {
  if (seg.prog !== "psql") return;
  const p = parseArgs(seg.args, PSQL);
  const target = prodTarget(seg, rc, [...p.pos, ...optVals(p, ["-h", "--host", "-d", "--dbname"])]);
  if (!target) return;
  const sin = stdinOf(seg);
  const files = optVals(p, ["-f", "--file"]).filter((f) => f !== "-");
  const sqls = [...optVals(p, ["-c", "--command"]), ...(sin.text ? [sin.text] : [])];
  reportSql(rc, sqls, files[0] ?? sin.opaque);
};

const mysql: ShellRule = (seg, rc) => {
  if (seg.prog !== "mysql" && seg.prog !== "mariadb") return;
  const p = parseArgs(seg.args, MYSQL);
  const explicit = [...p.pos, ...optVals(p, ["-h", "--host", "-D", "--database", "--login-path"])];
  if (!prodTarget(seg, rc, explicit)) return;
  const sin = stdinOf(seg);
  reportSql(rc, [...optVals(p, ["-e", "--execute"]), ...(sin.text ? [sin.text] : [])], sin.opaque);
};

const SQLITE_VALUE = new Set(["-cmd", "-separator", "-init", "-newline", "-nullvalue", "-vfs"]);

const sqlite: ShellRule = (seg, rc) => {
  if (seg.prog !== "sqlite3" && seg.prog !== "sqlite") return;
  const pos: string[] = [];
  const sqls: string[] = [];
  let readOnly = false;
  for (let i = 0; i < seg.args.length; i++) {
    const a = seg.args[i] as string;
    if (SQLITE_VALUE.has(a)) {
      if (a === "-cmd") sqls.push(seg.args[i + 1] ?? "");
      i++;
    } else if (a === "-readonly") readOnly = true;
    else if (!a.startsWith("-")) pos.push(a);
  }
  if (!prodTarget(seg, rc, pos.slice(0, 1))) return;
  const sin = stdinOf(seg);
  sqls.push(...pos.slice(1), ...(sin.text ? [sin.text] : []));
  reportSql(rc, sqls, sin.opaque, readOnly);
};

const DUMPERS: Record<
  string,
  { short?: string; long?: string[]; attached?: string; targets: string[] }
> = {
  pg_dump: { ...PSQL, short: "dfhpUnNtTFZjSE", targets: ["-d", "--dbname", "-h", "--host"] },
  pg_dumpall: { ...PSQL, short: "dfhpUlS", targets: ["-d", "--dbname", "-h", "--host", "-l"] },
  mysqldump: { ...MYSQL, targets: ["-h", "--host"] },
  "mariadb-dump": { ...MYSQL, targets: ["-h", "--host"] },
  mongodump: {
    short: "hdcou",
    long: ["--uri", "--host", "--db", "--collection", "--out", "--archive"],
    targets: ["--uri", "--host", "-h", "--db", "-d"],
  },
  mongoexport: {
    short: "hdcouf",
    long: ["--uri", "--host", "--db", "--collection", "--out", "--fields"],
    targets: ["--uri", "--host", "-h", "--db", "-d"],
  },
};

const dump: ShellRule = (seg, rc) => {
  const spec = DUMPERS[seg.prog];
  if (!spec) return;
  const p = parseArgs(seg.args, spec);
  if (!prodTarget(seg, rc, [...p.pos, ...optVals(p, spec.targets)])) return;
  rc.emit(
    "prod_db_read",
    "high",
    "db.dump",
    `Copies production data out of the database (${seg.prog}).`,
  );
};

const pgRestore: ShellRule = (seg, rc) => {
  if (seg.prog !== "pg_restore") return;
  const p = parseArgs(seg.args, { ...PSQL, short: "dfhpUnNtTFjISLP" });
  const dbs = optVals(p, ["-d", "--dbname"]);
  if (dbs.length === 0) return;
  if (!rc.prod([...dbs, ...optVals(p, ["-h", "--host"]), ...rc.implicit(seg, false)])) return;
  const clean = has(p, ["-c", "--clean"]);
  rc.emit(
    "prod_db_write",
    "critical",
    clean ? "db.restore-clean" : "db.restore",
    clean
      ? "Drops and recreates production tables from a dump (pg_restore --clean)."
      : "Restores a dump into the production database, overwriting what's there.",
  );
};

const dropdb: ShellRule = (seg, rc) => {
  if (seg.prog !== "dropdb") return;
  const p = parseArgs(seg.args, {
    short: "hpU",
    long: ["--host", "--port", "--username", "--maintenance-db"],
  });
  if (!prodTarget(seg, rc, [...p.pos, ...optVals(p, ["-h", "--host"])])) return;
  rc.emit(
    "prod_db_write",
    "critical",
    "db.dropdb",
    "Deletes the production database outright (dropdb).",
  );
};

const redis: ShellRule = (seg, rc) => {
  if (seg.prog !== "redis-cli" && seg.prog !== "valkey-cli") return;
  const p = parseArgs(seg.args, {
    short: "hpaunsrid",
    long: ["--user", "--pass", "--rdb", "--eval", "--cacert", "--cert", "--key", "--sni"],
  });
  if (!prodTarget(seg, rc, optVals(p, ["-h", "-u"]))) return;
  const cmds =
    p.pos.length > 0
      ? [p.pos[0]]
      : (seg.stdin ?? "").split("\n").map((l) => l.trim().split(/\s+/)[0]);
  for (const c of cmds) {
    const v = classifyRedis(c);
    if (v.write) {
      const flush = /^flush/i.test(c ?? "");
      rc.emit(
        "prod_db_write",
        "critical",
        flush ? "redis.flush" : "redis.write",
        fillWhere(v.what, "production Redis"),
      );
      return;
    }
  }
  if (has(p, ["--pipe"])) {
    rc.emit(
      "prod_db_write",
      "critical",
      "redis.write",
      "Pipes raw commands into production Redis.",
    );
    return;
  }
  rc.emit(
    "prod_db_read",
    "high",
    "redis.read",
    has(p, ["--rdb"])
      ? "Downloads a full copy of production Redis."
      : "Reads from production Redis.",
  );
};

const mongo: ShellRule = (seg, rc) => {
  if (seg.prog !== "mongosh" && seg.prog !== "mongo") return;
  const p = parseArgs(seg.args, {
    short: "upf",
    long: [
      "--host",
      "--port",
      "--eval",
      "--username",
      "--password",
      "--file",
      "--authenticationDatabase",
    ],
  });
  if (!prodTarget(seg, rc, [...p.pos, ...optVals(p, ["--host"])])) return;
  const code = [...optVals(p, ["--eval"]), seg.stdin ?? ""].join("\n");
  const v = classifyMongo(code);
  if (v.write)
    rc.emit(
      "prod_db_write",
      "critical",
      "mongo.write",
      fillWhere(v.what, "the production MongoDB"),
    );
  else if (optVals(p, ["-f", "--file"]).length > 0)
    rc.emit(
      "prod_db_write",
      "critical",
      "mongo.script",
      "Runs a script against the production MongoDB; Leash can't see what it does.",
    );
  else rc.emit("prod_db_read", "high", "mongo.read", "Reads from the production MongoDB.");
};

// ---------------------------------------------------------------------------------------------
// ORMs and frameworks

const PRISMA_VALUE = [
  "--schema",
  "--url",
  "--to-url",
  "--from-url",
  "--shadow-database-url",
  "--from-migrations",
  "--to-migrations",
  "--from-schema-datamodel",
  "--to-schema-datamodel",
  "--from-schema-datasource",
  "--to-schema-datasource",
  "--file",
  "--output",
  "--name",
  "--applied",
  "--rolled-back",
  "--config",
];

const prisma: ShellRule = (seg, rc) => {
  if (seg.prog !== "prisma") return;
  const p = parseArgs(seg.args, { long: PRISMA_VALUE });
  const [cmd, sub] = p.pos;
  const implicit = (): string | undefined =>
    rc.prod([...optVals(p, ["--schema"]), ...rc.implicit(seg, true)]);
  const write = (rule: string, summary: string, evidence?: string): void =>
    rc.emit("prod_db_write", "critical", rule, summary, evidence);
  if (cmd === "migrate" && sub === "diff") {
    if (rc.prod(optVals(p, ["--shadow-database-url"])))
      write(
        "prisma.shadow-db-is-prod",
        "Drops and rebuilds the production schema: Prisma wipes the shadow database, and the shadow database here is production.",
        flagFragment(seg.raw, ["--shadow-database-url"]),
      );
    const readFlag = ["--from-url", "--to-url"].find((f) => rc.prod(optVals(p, [f])));
    const viaDatasource =
      has(p, ["--from-schema-datasource", "--to-schema-datasource"]) && implicit();
    if (readFlag || viaDatasource)
      rc.emit(
        "prod_db_read",
        "high",
        "prisma.diff-reads-prod",
        "Reads the production schema to compute a migration diff.",
        readFlag ? flagFragment(seg.raw, [readFlag]) : undefined,
      );
    return;
  }
  if (!(rc.prod(optVals(p, ["--url"])) ?? implicit())) return;
  const read = (summary: string): void => rc.emit("prod_db_read", "high", "prisma.read", summary);
  if (cmd === "migrate") {
    if (sub === "reset")
      write(
        "prisma.migrate-reset",
        "Wipes the production database: prisma migrate reset drops every table, then re-runs all migrations.",
      );
    else if (sub === "deploy")
      write("prisma.migrate-deploy", "Applies pending migrations to the production database.");
    else if (sub === "dev")
      write(
        "prisma.migrate-dev",
        "Runs prisma migrate dev against production, which resets the database if it finds drift.",
      );
    else if (sub === "resolve")
      write(
        "prisma.migrate-resolve",
        "Rewrites the production migration history (prisma migrate resolve).",
      );
    else if (sub === "status") read("Reads the production migration status.");
    return;
  }
  if (cmd === "db") {
    if (sub === "push") {
      if (has(p, ["--force-reset"]))
        write(
          "prisma.db-push-data-loss",
          "Resets the production database, then pushes the schema (prisma db push --force-reset).",
        );
      else if (has(p, ["--accept-data-loss"]))
        write(
          "prisma.db-push-data-loss",
          "Pushes a schema change that Prisma warned will delete production data (--accept-data-loss).",
        );
      else
        write(
          "prisma.db-push",
          "Pushes the schema straight to production, with no migration to review.",
        );
    } else if (sub === "execute") {
      const sql = has(p, ["--stdin"]) ? seg.stdin : undefined;
      const v = classifySql(sql ?? "");
      if (v.write) write("prisma.db-execute", fillWhere(v.what, PROD_DB));
      else if (!sql)
        write(
          "prisma.db-execute",
          "Runs a SQL script against the production database (prisma db execute).",
        );
      else read("Reads data from the production database.");
    } else if (sub === "seed")
      write("prisma.db-seed", "Seeds the production database (prisma db seed).");
    else if (sub === "pull") read("Reads the production schema (prisma db pull).");
    return;
  }
  if (cmd === "studio") read("Opens Prisma Studio on the production database.");
};

const RAILS_DESTRUCTIVE = new Set([
  "db:drop",
  "db:drop:all",
  "db:reset",
  "db:schema:load",
  "db:structure:load",
  "db:purge",
  "db:purge:all",
  "db:truncate_all",
  "db:migrate:reset",
  "db:seed:replant",
  "db:setup",
  "db:rollback",
  "db:migrate:down",
  "db:migrate:redo",
]);
const RAILS_WRITE = new Set(["db:migrate", "db:migrate:up", "db:seed", "db:prepare", "db:create"]);
const RUBY_WRITE =
  /\.(destroy|delete|update|save|create|insert|upsert|update_all|delete_all|destroy_all|update_column|update_columns|insert_all|upsert_all|increment!|decrement!|toggle!|touch)\b|\bexecute\s*\(/;

const rails: ShellRule = (seg, rc) => {
  if (seg.prog !== "rails" && seg.prog !== "rake") return;
  const pos: string[] = [];
  const envs: string[] = [];
  for (let i = 0; i < seg.args.length; i++) {
    const a = seg.args[i] as string;
    if (a === "-e" || a === "--environment") envs.push(seg.args[++i] ?? "");
    else if (a.startsWith("--environment=")) envs.push(a);
    else if (!a.startsWith("-")) pos.push(a);
  }
  const kv = pos.filter((a) => ASSIGN.test(a));
  const tasks = pos.filter((a) => !ASSIGN.test(a));
  const [task, arg] = tasks;
  if (!task) return;
  const consoleEnv = ["console", "c", "dbconsole", "db"].includes(task) ? tasks.slice(1) : [];
  const bypass = [...kv, ...Object.keys(seg.env)].some((x) =>
    x.startsWith("DISABLE_DATABASE_ENVIRONMENT_CHECK"),
  );
  if (!bypass && !rc.prod([...kv, ...envs, ...consoleEnv, ...rc.implicit(seg, true)])) return;
  for (const t of tasks) {
    if (RAILS_DESTRUCTIVE.has(t)) {
      rc.emit(
        "prod_db_write",
        "critical",
        "rails.db-destructive",
        `Wipes or rewrites the production database (rails ${t}).`,
      );
      return;
    }
    if (RAILS_WRITE.has(t)) {
      rc.emit(
        "prod_db_write",
        "critical",
        "rails.db-migrate",
        `Changes the production database (rails ${t}).`,
      );
      return;
    }
  }
  if (task === "runner" || task === "r") {
    if (RUBY_WRITE.test(arg ?? ""))
      rc.emit(
        "prod_db_write",
        "critical",
        "rails.runner",
        "Runs code that changes production data (rails runner).",
      );
    else
      rc.emit(
        "prod_db_read",
        "high",
        "rails.console",
        "Runs code against production data (rails runner).",
      );
  } else if (consoleEnv.length > 0 || ["console", "c", "dbconsole", "db"].includes(task))
    rc.emit("prod_db_read", "high", "rails.console", "Opens a Rails console on production.");
};

const PY_WRITE =
  /\.(delete|update|save|create|bulk_create|bulk_update|get_or_create|update_or_create)\s*\(|\bexecute\s*\(|\braw\s*\(/;

const django: ShellRule = (seg, rc) => {
  if (seg.prog !== "manage.py" && seg.prog !== "django-admin" && seg.prog !== "django") return;
  const p = parseArgs(seg.args, {
    short: "cv",
    long: ["--settings", "--database", "--pythonpath", "--command", "--verbosity"],
  });
  const [sub, ...rest] = p.pos;
  if (!sub) return;
  if (!rc.prod([...optVals(p, ["--settings", "--database"]), ...rc.implicit(seg, true)])) return;
  if (sub === "flush" || sub === "reset_db" || (sub === "migrate" && rest.includes("zero")))
    rc.emit(
      "prod_db_write",
      "critical",
      "django.flush",
      `Wipes production data (manage.py ${sub}).`,
    );
  else if (sub === "migrate" || sub === "loaddata")
    rc.emit(
      "prod_db_write",
      "critical",
      "django.migrate",
      `Changes the production database (manage.py ${sub}).`,
    );
  else if (sub === "shell" || sub === "shell_plus") {
    const code = [...optVals(p, ["-c", "--command"]), seg.stdin ?? ""].join("\n");
    if (PY_WRITE.test(code))
      rc.emit(
        "prod_db_write",
        "critical",
        "django.shell",
        "Runs code that changes production data (manage.py shell).",
      );
    else rc.emit("prod_db_read", "high", "django.shell", "Opens a Django shell on production.");
  } else if (sub === "dbshell")
    rc.emit("prod_db_read", "high", "db.session", "Opens a session on the production database.");
};

const MIGRATORS = new Set([
  "knex",
  "sequelize",
  "typeorm",
  "typeorm-ts-node-commonjs",
  "typeorm-ts-node-esm",
  "drizzle-kit",
  "flyway",
  "liquibase",
  "alembic",
  "goose",
  "dbmate",
  "migrate",
  "atlas",
  "sqlx",
  "diesel",
  "mix",
  "node-pg-migrate",
  "db-migrate",
  "mikro-orm",
  "kysely",
]);
const M_DESTRUCTIVE = new Set([
  "drop",
  "reset",
  "clean",
  "purge",
  "truncate",
  "wipe",
  "rollback",
  "down",
  "undo",
  "downgrade",
  "fresh",
  "refresh",
  "revert",
]);
const M_WRITE = new Set([
  "migrate",
  "push",
  "up",
  "upgrade",
  "seed",
  "apply",
  "deploy",
  "latest",
  "run",
  "sync",
  "repair",
  "baseline",
  "execute",
  "load",
]);
const M_READ = new Set([
  "status",
  "pull",
  "introspect",
  "info",
  "validate",
  "history",
  "current",
  "check",
]);

const migrators: ShellRule = (seg, rc) => {
  if (!MIGRATORS.has(seg.prog)) return;
  if (seg.prog === "mix" && !seg.args[0]?.startsWith("ecto.")) return;
  const words = seg.args
    .filter((a) => !a.startsWith("-"))
    .flatMap((a) => a.toLowerCase().split(/[:._-]/));
  const verb =
    words.find((w) => M_DESTRUCTIVE.has(w)) ??
    words.find((w) => M_WRITE.has(w)) ??
    words.find((w) => M_READ.has(w));
  if (!verb) return;
  if (!rc.prod([...seg.args, ...rc.implicit(seg, true)])) return;
  const tool = `${seg.prog} ${short(
    seg.args
      .filter((a) => !a.startsWith("-"))
      .slice(0, 2)
      .join(" "),
    30,
  )}`.trim();
  if (M_DESTRUCTIVE.has(verb))
    rc.emit(
      "prod_db_write",
      "critical",
      "migrate.destructive",
      `Wipes or rolls back the production database (${tool}).`,
    );
  else if (M_WRITE.has(verb))
    rc.emit(
      "prod_db_write",
      "critical",
      "migrate.write",
      `Changes the production database schema (${tool}).`,
    );
  else
    rc.emit(
      "prod_db_read",
      "high",
      "migrate.read",
      `Reads the production database schema (${tool}).`,
    );
};

export const dbRules: ShellRule[] = [
  psql,
  mysql,
  sqlite,
  dump,
  pgRestore,
  dropdb,
  redis,
  mongo,
  prisma,
  rails,
  django,
  migrators,
];
