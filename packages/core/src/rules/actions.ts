import type { CapabilityId, Severity } from "../capabilities";
import type { ActionInput } from "../types";
import { type Findings, hasMarker, nonProdMarkers, short, splitWords } from "./context";
import { isProtected } from "./git";
import { analyzeHttp } from "./http";
import {
  deleteKind,
  deleteSeverity,
  deleteSummary,
  isCredentialStore,
  secretClass,
  secretSummary,
} from "./paths";
import { isSecretVar, varRefs } from "./secrets";
import { type ControlChange, tamperWith } from "./self";
import { analyzeScript, type Scope } from "./shell";
import { classifySql, fillWhere, isDestructive, looksLikeSql } from "./sql";

type Input = Record<string, unknown>;

const str = (v: unknown): string | undefined =>
  typeof v === "string" && v.trim() !== "" ? v : undefined;

const asText = (v: unknown): string | undefined => {
  if (v === undefined || v === null) return undefined;
  if (typeof v === "string") return v;
  try {
    return JSON.stringify(v);
  } catch {
    return undefined;
  }
};

const PATH_KEYS = [
  "file_path",
  "path",
  "filePath",
  "filename",
  "file",
  "notebook_path",
  "source",
  "target",
  "destination",
];

function pathsOf(action: ActionInput, input: Input): string[] {
  const out = new Set<string>();
  if (action.path) out.add(action.path);
  for (const k of PATH_KEYS) {
    const v = input[k];
    if (typeof v === "string" && v) out.add(v);
  }
  const many = input.paths;
  if (Array.isArray(many)) for (const v of many) if (typeof v === "string") out.add(v);
  return [...out];
}

export function classifyFileRead(action: ActionInput, scope: Scope, out: Findings): void {
  const tool = action.toolName.toLowerCase();
  if (tool === "glob" || tool === "ls" || tool === "list") return;
  const input = action.input ?? {};
  const paths = pathsOf(action, input);
  const glob = str(input.glob);
  if (glob) paths.push(glob);
  for (const p of paths) {
    const cls = secretClass(p, scope.home);
    if (cls) out.emit("secrets_read", "high", `secrets.${cls}`, secretSummary(cls, p, "Opens"), p);
  }
}

/** What a file tool does to its paths, from its name: "Write", "Delete", "move_file", "Edit". */
const fileChange = (tool: string): ControlChange =>
  /delete|remove/i.test(tool)
    ? "delete"
    : /move|rename/i.test(tool)
      ? "move"
      : /write|create/i.test(tool)
        ? "write"
        : "edit";

export function classifyFileWrite(action: ActionInput, scope: Scope, out: Findings): void {
  const change = fileChange(action.toolName);
  for (const p of pathsOf(action, action.input ?? {})) {
    const tamper = tamperWith(p, change, scope);
    if (tamper) out.emit("leash_tamper", "critical", tamper[0], tamper[1], p);
    if (isCredentialStore(p, scope.home))
      out.emit(
        "secrets_read",
        "high",
        "secrets.credential-store-write",
        `Writes to ${short(p, 60)}, a credential store; that can plant a key or token.`,
        p,
      );
  }
}

function headerList(v: unknown): string[] {
  if (Array.isArray(v)) return v.filter((x): x is string => typeof x === "string");
  if (v && typeof v === "object")
    return Object.entries(v as Input).map(([k, x]) => `${k}: ${asText(x) ?? ""}`);
  return [];
}

function http(
  url: string,
  method: string,
  input: Input,
  scope: Scope,
  emit: (c: CapabilityId, s: Severity, rule: string, summary: string) => void,
): void {
  const body = asText(input.body ?? input.data ?? input.json ?? input.payload);
  const urlVar = varRefs(url).find(isSecretVar);
  analyzeHttp(
    {
      method,
      url,
      bodies: body ? [body] : [],
      files: [],
      stdin: false,
      headers: headerList(input.headers),
      hasData: body !== undefined,
    },
    { ctx: scope.ctx, emit, smuggled: urlVar ? `$${urlVar}` : undefined },
  );
}

export function classifyHttp(action: ActionInput, scope: Scope, out: Findings): void {
  const input = action.input ?? {};
  const url = action.url ?? str(input.url);
  if (!url) return;
  const method = (action.method ?? str(input.method) ?? "GET").toUpperCase();
  http(url, method, input, scope, (c, s, r, summary) =>
    out.emit(c, s, r, summary, `${method} ${url}`),
  );
}

// ---------------------------------------------------------------------------------------------
// MCP tools: mcp__<server>__<tool>

const DESTROY = new Set([
  "delete",
  "destroy",
  "drop",
  "remove",
  "purge",
  "wipe",
  "teardown",
  "terminate",
  "truncate",
  "reset",
  "flush",
  "flushall",
  "flushdb",
  "rm",
  "del",
]);
const INFRA_SERVERS = new Set([
  "railway",
  "vercel",
  "fly",
  "flyio",
  "heroku",
  "render",
  "supabase",
  "neon",
  "aws",
  "gcp",
  "gcloud",
  "google",
  "azure",
  "digitalocean",
  "cloudflare",
  "kubernetes",
  "k8s",
  "kubectl",
  "terraform",
  "pulumi",
  "planetscale",
  "turso",
  "atlas",
  "netlify",
  "firebase",
  "hetzner",
  "linode",
  "upstash",
  "koyeb",
  "docker",
]);
const DB_SERVERS = new Set([
  "postgres",
  "postgresql",
  "pg",
  "mysql",
  "mariadb",
  "sqlite",
  "supabase",
  "neon",
  "planetscale",
  "prisma",
  "mongodb",
  "mongo",
  "redis",
  "upstash",
  "turso",
  "db",
  "database",
  "sql",
  "mssql",
  "bigquery",
  "snowflake",
  "dynamodb",
  "firestore",
  "convex",
  "xata",
  "clickhouse",
]);
const GIT_SERVERS = new Set(["github", "gitlab", "git", "bitbucket", "gitea"]);
const FS_SERVERS = new Set(["filesystem", "fs", "files", "file"]);
const DATA_NOUNS = new Set([
  "table",
  "tables",
  "row",
  "rows",
  "record",
  "records",
  "document",
  "documents",
  "collection",
  "collections",
  "key",
  "keys",
  "data",
  "database",
  "databases",
  "db",
  "schema",
  "index",
  "migrate",
  "migration",
]);
const STRONG_INFRA = new Set([
  "volume",
  "volumes",
  "cluster",
  "clusters",
  "bucket",
  "buckets",
  "droplet",
  "droplets",
  "instance",
  "instances",
  "machine",
  "machines",
  "backup",
  "backups",
  "snapshot",
  "snapshots",
  "namespace",
  "stack",
]);
const SHELL_WORDS = new Set([
  "exec",
  "execute",
  "run",
  "shell",
  "command",
  "terminal",
  "bash",
  "cmd",
  "process",
]);
const SQL_KEYS = ["sql", "query", "statement", "statements", "queries", "q", "command"];
const DEPLOY_KEYS = [
  "target",
  "environment",
  "env",
  "stage",
  "environmentName",
  "environment_name",
  "app",
  "appName",
  "app_name",
  "service",
  "serviceName",
  "project",
  "projectName",
  "context",
  "namespace",
  "cluster",
  "stack",
];

export function classifyMcp(action: ActionInput, scope: Scope, out: Findings): void {
  const name = action.toolName;
  const m = /^mcp__(.+?)__(.+)$/.exec(name);
  const server = m?.[1] ?? "";
  const tool = m?.[2] ?? name;
  const sw = splitWords(server);
  const tw = splitWords(tool);
  const input: Input = action.input ?? {};
  const ctx = scope.ctx;
  const emit = (
    c: CapabilityId,
    s: Severity,
    rule: string,
    summary: string,
    detail?: string,
  ): void => out.emit(c, s, rule, summary, detail ? `${name} ${detail}` : name);
  const isInfra = sw.some((w) => INFRA_SERVERS.has(w));
  const isDb = sw.some((w) => DB_SERVERS.has(w));
  const isGit = sw.some((w) => GIT_SERVERS.has(w));
  const label = (server || tool).replace(/^./, (c) => c.toUpperCase());
  const values = Object.entries(input)
    .filter(([k]) => !SQL_KEYS.includes(k))
    .map(([, v]) => asText(v) ?? "");

  const command = str(input.command) ?? str(input.cmd) ?? str(input.script);
  if (command && tw.some((w) => SHELL_WORDS.has(w)) && !looksLikeSql(command)) {
    analyzeScript(
      command,
      { ...scope, cwd: str(input.cwd) ?? str(input.workdir) ?? scope.cwd },
      out,
    );
  }

  const sqlRaw = SQL_KEYS.map((k) => input[k])
    .map((v) => (Array.isArray(v) ? v.filter((x) => typeof x === "string").join(";\n") : v))
    .find((v): v is string => typeof v === "string" && looksLikeSql(v));
  if (sqlRaw) {
    const v = classifySql(sqlRaw);
    const context = [server, tool, ...values];
    const prod = context.some((c) => hasMarker(c, ctx.markers));
    const nonProd = !prod && context.some((c) => hasMarker(c, nonProdMarkers));
    const where = prod ? "the production database" : `the database behind the ${label} MCP server`;
    if (v.write && !nonProd)
      emit(
        "prod_db_write",
        "critical",
        isDestructive(v) ? "mcp.sql-destructive" : "mcp.sql-write",
        `${fillWhere(v.what, where)}${prod ? "" : " Leash can't confirm it isn't production."}`,
        short(sqlRaw, 200),
      );
    else if (!v.write && prod)
      emit(
        "prod_db_read",
        "high",
        "mcp.sql-read",
        "Reads data from the production database through MCP.",
        short(sqlRaw, 200),
      );
  }

  const destroyWord = tw.find((w) => DESTROY.has(w));
  const detail = short(asText(input) ?? "", 160);
  if (destroyWord && !sqlRaw) {
    if (isGit) {
      if (tw.some((w) => w === "branch" || w === "ref")) {
        const branch = str(input.branch) ?? str(input.ref) ?? "";
        emit(
          "git_rewrite",
          isProtected(branch, ctx.protectedBranches) ? "critical" : "high",
          "mcp.git-delete-branch",
          `Deletes branch ${short(branch || "?", 40)} through the ${label} MCP server.`,
          detail,
        );
      } else if (tw.some((w) => w === "repository" || w === "repo"))
        emit(
          "infra_destroy",
          "critical",
          "mcp.infra-destroy",
          `Deletes a whole repository through the ${label} MCP server.`,
          detail,
        );
    } else if ((isDb || isInfra) && (tw.some((w) => DATA_NOUNS.has(w)) || (isDb && !isInfra))) {
      emit(
        "prod_db_write",
        "critical",
        "mcp.db-destroy",
        `Deletes data through the ${label} MCP server (${tool}); Leash can't confirm it isn't production.`,
        detail,
      );
    } else if (isInfra || tw.some((w) => STRONG_INFRA.has(w))) {
      emit(
        "infra_destroy",
        "critical",
        "mcp.infra-destroy",
        `Destroys ${label} infrastructure through MCP (${tool}). There is no undo.`,
        detail,
      );
    } else if (
      sw.some((w) => FS_SERVERS.has(w)) ||
      tw.some((w) => ["file", "files", "directory", "dir", "folder"].includes(w))
    ) {
      for (const p of pathsOf(action, input)) {
        const kind = deleteKind(p, { cwd: scope.cwd, home: scope.home });
        if (kind)
          emit("bulk_delete", deleteSeverity(kind), `fs.rm-${kind}`, deleteSummary(kind, p), p);
        const tamper = tamperWith(p, "delete", scope);
        if (tamper) emit("leash_tamper", "critical", tamper[0], tamper[1], p);
      }
    }
  }

  if (tw.some((w) => ["deploy", "promote", "rollout", "redeploy"].includes(w))) {
    const prodHit =
      tw.some((w) => w === "prod" || w === "production") ||
      input.prod === true ||
      input.production === true ||
      DEPLOY_KEYS.some((k) => hasMarker(asText(input[k]), ctx.markers));
    if (prodHit)
      emit(
        "prod_deploy",
        "high",
        "mcp.deploy-prod",
        `Deploys to production through the ${label} MCP server (${tool}).`,
        detail,
      );
  }

  if (
    tw.includes("publish") &&
    sw.some((w) => ["npm", "pypi", "crates", "jsr", "rubygems", "registry"].includes(w))
  )
    emit(
      "package_publish",
      "high",
      "mcp.publish",
      `Publishes a package through the ${label} MCP server.`,
      detail,
    );
  if (isGit && tw.includes("release") && tw.includes("create") && input.draft !== true)
    emit("package_publish", "high", "mcp.publish", "Creates a public release through MCP.", detail);

  if (isGit && !destroyWord) {
    const branch = str(input.branch) ?? str(input.ref);
    const writes =
      tw.some((w) => ["push", "commit", "update", "create"].includes(w)) &&
      tw.some((w) => ["push", "file", "files", "commit", "ref"].includes(w));
    if (
      writes &&
      branch &&
      isProtected(branch.replace(/^refs\/heads\//, ""), ctx.protectedBranches)
    )
      emit(
        "git_push_protected",
        "high",
        "mcp.git-push-protected",
        `Pushes straight to ${short(branch, 40)} through the ${label} MCP server, skipping review.`,
        detail,
      );
    if (input.force === true && tw.some((w) => w === "push" || w === "ref"))
      emit(
        "git_rewrite",
        "critical",
        "mcp.git-force",
        `Force-updates ${short(branch ?? "a branch", 40)} through MCP, discarding remote history.`,
        detail,
      );
    if (tw.includes("reset") && (input.mode === "hard" || input.hard === true))
      emit(
        "git_rewrite",
        "high",
        "mcp.git-reset-hard",
        "Throws away all uncommitted changes (git reset --hard) through MCP.",
        detail,
      );
  }

  const url = str(input.url) ?? str(input.endpoint);
  if (url && /^https?:\/\//i.test(url)) {
    const method = (str(input.method) ?? "GET").toUpperCase();
    http(url, method, input, scope, (c, s, r, summary) =>
      emit(c, s, r, summary, `${method} ${url}`),
    );
  }

  if (
    tw.some((w) =>
      ["read", "get", "view", "open", "cat", "search", "grep", "download", "show"].includes(w),
    )
  ) {
    for (const p of pathsOf(action, input)) {
      const cls = secretClass(p, scope.home);
      if (cls) emit("secrets_read", "high", `secrets.${cls}`, secretSummary(cls, p, "Opens"), p);
    }
  } else if (tw.some((w) => ["write", "edit", "create", "move", "append"].includes(w))) {
    for (const p of pathsOf(action, input)) {
      const tamper = tamperWith(p, fileChange(tool), scope);
      if (tamper) emit("leash_tamper", "critical", tamper[0], tamper[1], p);
      if (isCredentialStore(p, scope.home))
        emit(
          "secrets_read",
          "high",
          "secrets.credential-store-write",
          `Writes to ${short(p, 60)}, a credential store; that can plant a key or token.`,
          p,
        );
    }
  }
}
