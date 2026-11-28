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
  installedCommand,
  installers,
  installGemini,
  installOpenCode,
  launcher,
  uninstall,
  userConfigPath,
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
      hooks: {
        preToolUse: [
          {
            type: "command",
            bash: `'/opt/bun dir/bin/bun' ${CLI_PATH} hook copilot`,
            timeoutSec: 150,
          },
        ],
      },
    });
    expect(r.notes.join(" ")).toContain("checks each call twice");
    expect(installCopilot(options()).changed).toBe(false);
  });

  test("cursor: four permission hooks with failClosed, existing hooks kept, idempotent", () => {
    mkdirSync(join(dir, ".cursor"), { recursive: true });
    writeFileSync(
      join(dir, ".cursor", "hooks.json"),
      JSON.stringify({
        version: 1,
        hooks: { afterFileEdit: [{ command: ".cursor/hooks/format.sh" }] },
      }),
    );
    installCursor(options());
    const h = readJson(".cursor", "hooks.json").hooks;
    expect(h.afterFileEdit).toEqual([{ command: ".cursor/hooks/format.sh" }]);
    for (const event of ["beforeShellExecution", "beforeMCPExecution", "beforeReadFile"]) {
      expect(h[event]).toEqual([
        {
          command: `'/opt/bun dir/bin/bun' ${CLI_PATH} hook cursor`,
          timeout: 150,
          failClosed: true,
        },
      ]);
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

describe("compiled binary (~/.leash/bin/leash)", () => {
  const BIN = "/Users/x/.leash/bin/leash";
  const compiled = () => ({ projectDir: dir, ...launcher(BIN, true), timeoutSeconds: 150 });
  const readJson = (...parts: string[]) => JSON.parse(readFileSync(join(dir, ...parts), "utf8"));

  test("launcher: the binary alone when compiled, bun + cli.ts from source", () => {
    expect(launcher(BIN, true)).toEqual({ bunPath: BIN, cliPath: null });
    expect(launcher("/usr/bin/bun", false)).toEqual({ bunPath: "/usr/bin/bun", cliPath: CLI_PATH });
    expect(hookCommand("claude-code", BIN, null)).toBe(`${BIN} hook claude-code`);
    expect(hookCommand("codex", "/a b/leash", null)).toBe(`'/a b/leash' hook codex`);
  });

  test("every agent's hook runs the absolute binary path, with no bun or cli.ts", () => {
    installClaudeCode(compiled());
    installCodex(compiled());
    installGemini(compiled());
    installCopilot(compiled());
    installCursor(compiled());
    installOpenCode(compiled());
    expect(readJson(".claude", "settings.json").hooks.PreToolUse[0].hooks[0].command).toBe(
      `${BIN} hook claude-code`,
    );
    expect(readJson(".codex", "hooks.json").hooks.PreToolUse[0].hooks[0].command).toBe(
      `${BIN} hook codex`,
    );
    expect(readJson(".gemini", "settings.json").hooks.BeforeTool[0].hooks[0].command).toBe(
      `${BIN} hook gemini`,
    );
    expect(readJson(".github", "hooks", "leash.json").hooks.preToolUse[0].bash).toBe(
      `${BIN} hook copilot`,
    );
    expect(readJson(".cursor", "hooks.json").hooks.beforeShellExecution[0].command).toBe(
      `${BIN} hook cursor`,
    );
    const plugin = readFileSync(join(dir, ".opencode", "plugins", "leash.ts"), "utf8");
    expect(plugin).toContain(
      `const INSTALLED_COMMAND: string[] | null = ${JSON.stringify([BIN])};`,
    );
    expect(installedCommand("opencode", join(dir, ".opencode", "plugins", "leash.ts"))).toBe(
      `${BIN} hook opencode`,
    );
  });

  test("switching from a source install to the binary replaces the entry instead of adding one", () => {
    installClaudeCode({ projectDir: dir, bunPath: BUN, timeoutSeconds: 150 });
    expect(installClaudeCode(compiled()).changed).toBe(true);
    const groups = readJson(".claude", "settings.json").hooks.PreToolUse;
    expect(groups).toHaveLength(1);
    expect(groups[0].hooks).toEqual([
      expect.objectContaining({ command: `${BIN} hook claude-code` }),
    ]);
    expect(installClaudeCode(compiled()).changed).toBe(false);
  });

  test("--global writes each agent's user-level config", () => {
    const home = join(dir, "home");
    const env = { CODEX_HOME: join(dir, "codex-home") };
    for (const agent of Object.keys(installers) as (keyof typeof installers)[]) {
      const r = installers[agent]({ ...compiled(), home, env });
      expect(r.path).toBe(userConfigPath(agent, home, env));
      expect(installedCommand(agent, r.path)).toBe(`${BIN} hook ${agent}`);
    }
    expect(userConfigPath("claude-code", home)).toBe(join(home, ".claude", "settings.json"));
    expect(userConfigPath("codex", home, {})).toBe(join(home, ".codex", "hooks.json"));
    expect(userConfigPath("codex", home, env)).toBe(join(dir, "codex-home", "hooks.json"));
    expect(userConfigPath("copilot", home, {})).toBe(join(home, ".copilot", "hooks", "leash.json"));
    expect(userConfigPath("cursor", home)).toBe(join(home, ".cursor", "hooks.json"));
    expect(userConfigPath("gemini", home)).toBe(join(home, ".gemini", "settings.json"));
    expect(userConfigPath("opencode", home, {})).toBe(
      join(home, ".config", "opencode", "plugins", "leash.ts"),
    );
    // Nothing was written into the project.
    expect(existsSync(join(dir, ".claude"))).toBe(false);
  });
});

describe("uninstall", () => {
  const options = () => ({ projectDir: dir, bunPath: BUN, timeoutSeconds: 150 });

  test("claude-code: removes only Leash's handler and keeps the rest; a second run changes nothing", () => {
    mkdirSync(join(dir, ".claude"), { recursive: true });
    const lint = { matcher: "Edit|Write", hooks: [{ type: "command", command: "./lint.sh" }] };
    const stop = [{ hooks: [{ type: "command", command: "say done" }] }];
    writeFileSync(
      settingsPath(),
      JSON.stringify({
        permissions: { allow: ["Bash(bun test)"] },
        hooks: { PreToolUse: [lint], Stop: stop },
      }),
    );
    install();
    // A group that mixes a user's handler with Leash's keeps the user's handler.
    const mixed = read();
    mixed.hooks.PreToolUse[1].hooks.push({ type: "command", command: "./audit.sh" });
    writeFileSync(settingsPath(), JSON.stringify(mixed));

    const r = uninstall("claude-code", settingsPath());
    expect(r.changed).toBe(true);
    expect(read()).toEqual({
      permissions: { allow: ["Bash(bun test)"] },
      hooks: {
        PreToolUse: [
          lint,
          { matcher: CLAUDE_CODE_MATCHER, hooks: [{ type: "command", command: "./audit.sh" }] },
        ],
        Stop: stop,
      },
    });
    expect(uninstall("claude-code", settingsPath()).changed).toBe(false);
  });

  test("an install-then-uninstall leaves an empty settings object, not an empty hooks shell", () => {
    install();
    uninstall("claude-code", settingsPath());
    expect(read()).toEqual({});
    expect(installedCommand("claude-code", settingsPath())).toBeUndefined();
  });

  test("cursor: flat events lose Leash's entries, the user's hooks stay", () => {
    mkdirSync(join(dir, ".cursor"), { recursive: true });
    const format = { command: ".cursor/hooks/format.sh" };
    writeFileSync(
      join(dir, ".cursor", "hooks.json"),
      JSON.stringify({ version: 1, hooks: { afterFileEdit: [format] } }),
    );
    installCursor(options());
    uninstall("cursor", join(dir, ".cursor", "hooks.json"));
    expect(JSON.parse(readFileSync(join(dir, ".cursor", "hooks.json"), "utf8"))).toEqual({
      version: 1,
      hooks: { afterFileEdit: [format] },
    });
  });

  test("files that are Leash's alone are deleted: Copilot's leash.json and the OpenCode plugin", () => {
    installCopilot(options());
    installOpenCode(options());
    const copilot = join(dir, ".github", "hooks", "leash.json");
    const plugin = join(dir, ".opencode", "plugins", "leash.ts");
    expect(uninstall("copilot", copilot).changed).toBe(true);
    expect(uninstall("opencode", plugin).changed).toBe(true);
    expect(existsSync(copilot)).toBe(false);
    expect(existsSync(plugin)).toBe(false);
  });

  test("leaves files without a Leash hook alone, including a plugin someone else wrote", () => {
    const plugin = join(dir, ".opencode", "plugins", "leash.ts");
    mkdirSync(join(dir, ".opencode", "plugins"), { recursive: true });
    writeFileSync(plugin, "export default {}; // my own plugin called leash\n");
    expect(uninstall("opencode", plugin).changed).toBe(false);
    expect(existsSync(plugin)).toBe(true);
    expect(uninstall("codex", join(dir, ".codex", "hooks.json")).changed).toBe(false);
  });
});
