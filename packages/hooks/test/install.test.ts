import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { detectAgents, inUse } from "../src/detect";
import {
  CLAUDE_CODE_MATCHER,
  CLI_PATH,
  CODEX_MATCHER,
  GEMINI_MATCHER,
  hookCommand,
  installClaudeCode,
  installCodex,
  installCopilot,
  installCursor,
  installGemini,
  installOpenCode,
} from "../src/install";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "leash-install-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const BUN = "/opt/bun dir/bin/bun";
const settingsPath = () => join(dir, ".claude", "settings.json");
const read = () => JSON.parse(readFileSync(settingsPath(), "utf8"));
const install = (timeoutSeconds = 150) =>
  installClaudeCode({ projectDir: dir, bunPath: BUN, timeoutSeconds });

describe("install claude-code", () => {
  test("creates settings with one anchored PreToolUse entry", () => {
    const result = install();
    expect(result).toMatchObject({ changed: true, created: true });
    expect(read()).toEqual({
      hooks: {
        PreToolUse: [
          {
            matcher: CLAUDE_CODE_MATCHER,
            hooks: [
              {
                type: "command",
                command: `'/opt/bun dir/bin/bun' ${CLI_PATH} hook claude-code`,
                timeout: 150,
                onFailure: "block",
                statusMessage: "Leash is checking this action",
              },
            ],
          },
        ],
      },
    });
  });

  test("is idempotent: a second run changes nothing", () => {
    install();
    const before = readFileSync(settingsPath(), "utf8");
    const second = install();
    expect(second.changed).toBe(false);
    expect(second.notes[0]).toContain("nothing changed");
    expect(readFileSync(settingsPath(), "utf8")).toBe(before);
  });

  test("keeps other settings and hooks, and updates the Leash entry in place", () => {
    mkdirSync(join(dir, ".claude"), { recursive: true });
    const lint = { matcher: "Edit|Write", hooks: [{ type: "command", command: "./lint.sh" }] };
    writeFileSync(
      settingsPath(),
      JSON.stringify({
        permissions: { allow: ["Bash(bun test)"] },
        hooks: {
          PreToolUse: [lint],
          Stop: [{ hooks: [{ type: "command", command: "say done" }] }],
        },
      }),
    );
    expect(install(150).changed).toBe(true);
    expect(install(300).changed).toBe(true); // timeout changed → entry replaced, not duplicated
    const settings = read();
    expect(settings.permissions).toEqual({ allow: ["Bash(bun test)"] });
    expect(settings.hooks.Stop).toHaveLength(1);
    expect(settings.hooks.PreToolUse).toHaveLength(2);
    expect(settings.hooks.PreToolUse[0]).toEqual(lint);
    expect(settings.hooks.PreToolUse[1].hooks[0].timeout).toBe(300);
    expect(install(300).changed).toBe(false);
  });

  test("refuses to overwrite a settings file that isn't JSON", () => {
    mkdirSync(join(dir, ".claude"), { recursive: true });
    writeFileSync(settingsPath(), "{ not json");
    expect(() => install()).toThrow("isn't valid JSON");
    expect(readFileSync(settingsPath(), "utf8")).toBe("{ not json");
  });

  test("shell-quotes paths with spaces and quotes", () => {
    expect(hookCommand("claude-code", "/usr/bin/bun", "/a b/it's/cli.ts")).toBe(
      `/usr/bin/bun '/a b/it'\\''s/cli.ts' hook claude-code`,
    );
  });
});

describe("install opencode", () => {
  test("copies the plugin with the CLI command baked in, idempotently", () => {
    const first = installOpenCode({ projectDir: dir, bunPath: BUN });
    expect(first).toMatchObject({ changed: true, created: true });
    const target = join(dir, ".opencode", "plugins", "leash.ts");
    expect(existsSync(target)).toBe(true);
    const text = readFileSync(target, "utf8");
    expect(text).toContain(
      `const INSTALLED_COMMAND: string[] | null = ${JSON.stringify([BUN, CLI_PATH])};`,
    );
    expect(installOpenCode({ projectDir: dir, bunPath: BUN }).changed).toBe(false);
  });

  test("the installed plugin loads and exports both plugin APIs", async () => {
    installOpenCode({ projectDir: dir, bunPath: process.execPath });
    const mod = await import(join(dir, ".opencode", "plugins", "leash.ts"));
    expect(mod.default.id).toBe("leash");
    expect(typeof mod.default.setup).toBe("function");
    const hooks = await mod.default.server({ directory: dir });
    expect(typeof hooks["tool.execute.before"]).toBe("function");
  });
});

describe("install codex, gemini, copilot, cursor (project config only)", () => {
  const options = () => ({ projectDir: dir, bunPath: BUN, timeoutSeconds: 150 });
  const readJson = (...parts: string[]) => JSON.parse(readFileSync(join(dir, ...parts), "utf8"));

  test("codex: .codex/hooks.json PreToolUse with an anchored matcher, idempotent", () => {
    expect(installCodex(options()).changed).toBe(true);
    expect(readJson(".codex", "hooks.json")).toEqual({
      hooks: {
        PreToolUse: [
          {
            matcher: CODEX_MATCHER,
            hooks: [
              {
                type: "command",
                command: `'/opt/bun dir/bin/bun' ${CLI_PATH} hook codex`,
                timeout: 150,
                statusMessage: "Leash is checking this action",
              },
            ],
          },
        ],
      },
    });
    expect(installCodex(options()).changed).toBe(false);
  });

  test("gemini: BeforeTool in .gemini/settings.json, timeout in ms, other settings kept", () => {
    mkdirSync(join(dir, ".gemini"), { recursive: true });
    writeFileSync(join(dir, ".gemini", "settings.json"), JSON.stringify({ theme: "GitHub" }));
    installGemini(options());
    const s = readJson(".gemini", "settings.json");
    expect(s.theme).toBe("GitHub");
    expect(s.hooks.BeforeTool[0].matcher).toBe(GEMINI_MATCHER);
    expect(s.hooks.BeforeTool[0].hooks[0]).toMatchObject({ name: "leash", timeout: 150_000 });
    expect(installGemini(options()).changed).toBe(false);
  });

  test("copilot: .github/hooks/leash.json version 1, bash + timeoutSec, warns about .claude double-run", () => {
    installClaudeCode(options());
    const r = installCopilot(options());
    expect(readJson(".github", "hooks", "leash.json")).toEqual({
      version: 1,
      hooks: { preToolUse: [{ type: "command", bash: `'/opt/bun dir/bin/bun' ${CLI_PATH} hook copilot`, timeoutSec: 150 }] },
    });
    expect(r.notes.join(" ")).toContain("checks each call twice");
    expect(installCopilot(options()).changed).toBe(false);
  });

  test("cursor: four permission hooks with failClosed, existing hooks kept, idempotent", () => {
    mkdirSync(join(dir, ".cursor"), { recursive: true });
    writeFileSync(
      join(dir, ".cursor", "hooks.json"),
      JSON.stringify({ version: 1, hooks: { afterFileEdit: [{ command: ".cursor/hooks/format.sh" }] } }),
    );
    installCursor(options());
    const h = readJson(".cursor", "hooks.json").hooks;
    expect(h.afterFileEdit).toEqual([{ command: ".cursor/hooks/format.sh" }]);
    for (const event of ["beforeShellExecution", "beforeMCPExecution", "beforeReadFile"]) {
      expect(h[event]).toEqual([{ command: `'/opt/bun dir/bin/bun' ${CLI_PATH} hook cursor`, timeout: 150, failClosed: true }]);
    }
    expect(h.preToolUse[0]).toMatchObject({ matcher: "Write|Delete", failClosed: true });
    expect(installCursor(options()).changed).toBe(false);
    expect(installCursor({ ...options(), timeoutSeconds: 300 }).changed).toBe(true);
    expect(readJson(".cursor", "hooks.json").hooks.beforeReadFile).toHaveLength(1);
  });
});

describe("detect", () => {
  test("finds agents from repo files and reports which are already hooked", () => {
    mkdirSync(join(dir, ".cursor"), { recursive: true });
    writeFileSync(join(dir, "GEMINI.md"), "# notes");
    installCodex({ projectDir: dir, bunPath: BUN, timeoutSeconds: 150 });
    const found = detectAgents(dir, () => null);
    const used = inUse(found).map((a) => ({ agent: a.agent, leash: a.leash }));
    expect(used).toEqual([
      { agent: "codex", leash: true },
      { agent: "cursor", leash: false },
      { agent: "gemini", leash: false },
    ]);
  });
});
