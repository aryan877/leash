/**
 * Leash for OpenCode. Before every tool call it asks `leash hook opencode` (the same decision path
 * as the Claude Code hook) and throws to block the call, with a reason the agent can read.
 *
 * One default export serves both plugin APIs (https://opencode.ai/docs/build/plugins/server#support-v1):
 * - V1 (OpenCode 1.18.29+): `server()` returns the `tool.execute.before` hook.
 * - V2: `setup(ctx)` registers `ctx.tool.hook("execute.before", …)`.
 *
 * Install with `leash install opencode --project <dir>` (or `--global`), which copies this file to
 * `<dir>/.opencode/plugins/leash.ts` (or `~/.config/opencode/plugins/leash.ts`) and bakes in the
 * absolute path of the CLI.
 * Self-contained on purpose: no imports beyond Node built-ins, so it loads from any project.
 */
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

// `leash install opencode` replaces null with ["<home>/.leash/bin/leash"] (the installed binary)
// or, from source, ["<bun>", "<leash>/packages/hooks/src/cli.ts"].
const INSTALLED_COMMAND: string[] | null = null; // leash:installed-command

interface LeashVerdict {
  outcome: "pass" | "allow" | "deny" | "ask";
  reason?: string;
}

function leashCommand(): string[] {
  const override = process.env.LEASH_CLI;
  if (override)
    return override.trim().startsWith("[") ? (JSON.parse(override) as string[]) : [override];
  if (INSTALLED_COMMAND) return INSTALLED_COMMAND;
  return ["bun", fileURLToPath(new URL("../src/cli.ts", import.meta.url))];
}

const holdMs = () => (Number(process.env.LEASH_APPROVAL_TIMEOUT_SECONDS) || 120) * 1000 + 15_000;

function askLeash(payload: Record<string, unknown>): Promise<LeashVerdict> {
  const [bin, ...args] = leashCommand();
  return new Promise((resolve, reject) => {
    if (!bin) return reject(new Error("no Leash command configured"));
    const child = spawn(bin, [...args, "hook", "opencode"], { stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("timed out waiting for Leash"));
    }, holdMs());
    child.stdout.on("data", (d) => {
      stdout += d;
    });
    child.stderr.on("data", (d) => {
      stderr += d;
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      try {
        resolve(JSON.parse(stdout) as LeashVerdict);
      } catch {
        reject(new Error(`leash exited ${code}: ${(stderr || stdout).trim().slice(0, 300)}`));
      }
    });
    child.stdin.end(JSON.stringify(payload));
  });
}

async function guard(
  tool: string,
  args: unknown,
  directory: string | undefined,
  sessionID?: string,
  callID?: string,
) {
  let verdict: LeashVerdict;
  try {
    verdict = await askLeash({ tool, args: args ?? {}, directory, sessionID, callID });
  } catch (error) {
    // Fail closed: if Leash can't answer, the call doesn't run.
    throw new Error(
      `Leash could not check this ${tool} call (${(error as Error).message}), so it was blocked.`,
    );
  }
  // OpenCode has no prompt a plugin can fall back to, so "ask" blocks too.
  if (verdict.outcome === "deny" || verdict.outcome === "ask") {
    throw new Error(verdict.reason ?? `Leash blocked this ${tool} call.`);
  }
}

interface V1Input {
  tool: string;
  sessionID?: string;
  callID?: string;
}
interface V2Event {
  tool: string;
  input?: unknown;
  sessionID?: string;
  callID?: string;
}
interface V2Context {
  location?: { directory?: string };
  tool: {
    hook(name: "execute.before", callback: (event: V2Event) => Promise<void>): Promise<unknown>;
  };
}

export default {
  id: "leash",
  async setup(ctx: V2Context) {
    await ctx.tool.hook("execute.before", (event) =>
      guard(event.tool, event.input, ctx.location?.directory, event.sessionID, event.callID),
    );
  },
  async server(context: { directory?: string }) {
    return {
      "tool.execute.before": async (input: V1Input, output: { args?: unknown }) =>
        guard(input.tool, output.args, context.directory, input.sessionID, input.callID),
    };
  },
};
