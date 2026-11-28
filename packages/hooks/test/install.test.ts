import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CLAUDE_CODE_MATCHER,
  CLI_PATH,
  claudeHookCommand,
  installClaudeCode,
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
  installClaudeCode({ settingsPath: settingsPath(), bunPath: BUN, timeoutSeconds });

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
    expect(claudeHookCommand("/usr/bin/bun", "/a b/it's/cli.ts")).toBe(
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
