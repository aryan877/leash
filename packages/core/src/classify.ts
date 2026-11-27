import { classifyFileRead, classifyFileWrite, classifyHttp, classifyMcp } from "./rules/actions";
import { type Ctx, Findings, normDomain } from "./rules/context";
import { homeOf } from "./rules/paths";
import { analyzeScript, newScope, type Scope } from "./rules/shell";
import type { ActionInput, Finding } from "./types";

export interface ClassifyContext {
  /** Hostnames, env var names or URL fragments that mean "production", e.g. "PROD_DATABASE_URL". */
  prodMarkers: string[];
  /** Domains agents may send data to. */
  egressAllowlist: string[];
  /** Branch names treated as protected. */
  protectedBranches: string[];
}

export const defaultContext: ClassifyContext = {
  prodMarkers: ["PROD", "PRODUCTION", "prod.", "-prod", "_prod"],
  egressAllowlist: ["github.com", "api.github.com", "registry.npmjs.org", "localhost", "127.0.0.1"],
  protectedBranches: ["main", "master", "production", "release"],
};

function compile(c: Partial<ClassifyContext>): Ctx {
  return {
    markers: (c.prodMarkers ?? defaultContext.prodMarkers)
      .map((m) => m.toLowerCase())
      .filter(Boolean),
    allow: (c.egressAllowlist ?? defaultContext.egressAllowlist).map(normDomain).filter(Boolean),
    protectedBranches: c.protectedBranches ?? defaultContext.protectedBranches,
  };
}

function scopeFor(context: Partial<ClassifyContext>, cwd: string | undefined): Scope {
  return newScope(compile(context), cwd, homeOf(cwd));
}

/**
 * Pure and deterministic: turns one agent action into the risky capabilities it would use.
 * Returns [] for ordinary work. Findings are de-duplicated by (capability, rule), critical first.
 */
export function classify(
  action: ActionInput,
  context: Partial<ClassifyContext> = defaultContext,
): Finding[] {
  const scope = scopeFor(context, action.cwd);
  const out = new Findings();
  const input = action.input ?? {};
  switch (action.kind) {
    case "shell": {
      const command = action.command ?? (typeof input.command === "string" ? input.command : "");
      analyzeScript(command, scope, out);
      break;
    }
    case "file_read":
      classifyFileRead(action, scope, out);
      break;
    case "file_write":
      classifyFileWrite(action, scope, out);
      break;
    case "http":
      classifyHttp(action, scope, out);
      break;
    case "mcp":
      classifyMcp(action, scope, out);
      break;
  }
  return out.list();
}

/** Classifies one shell command line (which may chain many commands). */
export function classifyCommand(
  command: string,
  context: Partial<ClassifyContext> = defaultContext,
  cwd?: string,
): Finding[] {
  const out = new Findings();
  analyzeScript(command, scopeFor(context, cwd), out);
  return out.list();
}
