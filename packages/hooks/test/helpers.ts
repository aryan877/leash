import type { Decision, Finding } from "@leash/core";
import type { LeashConfig } from "../src/config";
import type { FetchLike } from "../src/gateway-client";
import type { HookDeps } from "../src/hook";

export const critical: Finding = {
  capability: "prod_db_write",
  severity: "critical",
  summary: "Drops and rebuilds the production schema.",
  evidence: '--shadow-database-url "$PROD_DATABASE_URL"',
  rule: "prisma.shadow-db-is-prod",
};

export const high: Finding = {
  capability: "secrets_read",
  severity: "high",
  summary: "Reads a .env file.",
  evidence: ".env",
  rule: "secrets.dotenv",
};

export const config: LeashConfig = {
  gatewayUrl: "http://gateway.test",
  token: "t0k3n",
  approvalTimeoutSeconds: 1,
  sources: [],
};

export interface Recorded {
  url: string;
  init?: RequestInit;
}

/** A fetch that records calls and answers with `respond`. */
export function mockFetch(
  respond: (url: string, init?: RequestInit) => Response | Promise<Response>,
) {
  const calls: Recorded[] = [];
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, init });
    return respond(url, init);
  };
  return { fetch, calls };
}

export const refused: FetchLike = async () => {
  throw new TypeError("Unable to connect. Is the computer able to access the url?");
};

export function decision(outcome: Decision["outcome"], extra: Partial<Decision> = {}): Decision {
  return {
    id: "dec_1",
    at: "2026-11-28T10:00:00.000Z",
    agent: { id: "claude-code@test", tool: "claude-code" },
    action: { kind: "shell", toolName: "Bash", command: "x" },
    findings: [critical],
    outcome,
    reason: `prod_db_write is off for claude-code@test`,
    killSwitch: false,
    ...extra,
  };
}

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

export function deps(overrides: Partial<HookDeps> & { findings?: Finding[] } = {}): HookDeps {
  const { findings = [], ...rest } = overrides;
  return {
    env: {},
    config: () => config,
    git: () => undefined,
    host: "test",
    classify: () => findings,
    // Unit tests never write to the real ~/.leash/spool; activity tests pass their own sink.
    activity: false,
    ...rest,
  };
}

export const bashPayload = (command: string) =>
  JSON.stringify({
    session_id: "sess-1",
    cwd: "/repo",
    hook_event_name: "PreToolUse",
    tool_name: "Bash",
    tool_input: { command },
  });
