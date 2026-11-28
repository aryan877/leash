import { describe, expect, test } from "bun:test";
import { fromClaudeCode, fromOpenCode } from "../src/normalise";

const claude = (tool_name: string, tool_input: Record<string, unknown>) => ({
  session_id: "sess-1",
  cwd: "/repo",
  hook_event_name: "PreToolUse",
  tool_name,
  tool_input,
});

describe("fromClaudeCode", () => {
  test("Bash → shell with the command", () => {
    const call = fromClaudeCode(
      claude("Bash", { command: "npx prisma migrate reset --force", description: "x" }),
    );
    expect(call).toEqual({
      cwd: "/repo",
      sessionId: "sess-1",
      action: {
        kind: "shell",
        toolName: "Bash",
        command: "npx prisma migrate reset --force",
        cwd: "/repo",
        input: { command: "npx prisma migrate reset --force", description: "x" },
      },
    });
  });

  test("Read, Glob and Grep → file_read with a path classify() can see", () => {
    expect(fromClaudeCode(claude("Read", { file_path: "/repo/.env" }))?.action).toMatchObject({
      kind: "file_read",
      path: "/repo/.env",
    });
    expect(fromClaudeCode(claude("Glob", { pattern: "**/.env*" }))?.action).toMatchObject({
      kind: "file_read",
      path: "/repo/**/.env*",
    });
    expect(fromClaudeCode(claude("Glob", { pattern: "*.ts", path: "/other" }))?.action.path).toBe(
      "/other/*.ts",
    );
    expect(
      fromClaudeCode(claude("Grep", { pattern: "KEY", path: "/repo/config" }))?.action,
    ).toMatchObject({
      kind: "file_read",
      path: "/repo/config",
    });
    expect(fromClaudeCode(claude("Grep", { pattern: "KEY", glob: ".env*" }))?.action.path).toBe(
      "/repo/.env*",
    );
  });

  test("Write, Edit, MultiEdit, NotebookEdit → file_write", () => {
    for (const tool of ["Write", "Edit", "MultiEdit"]) {
      expect(fromClaudeCode(claude(tool, { file_path: "/repo/a.ts" }))?.action).toMatchObject({
        kind: "file_write",
        toolName: tool,
        path: "/repo/a.ts",
      });
    }
    expect(
      fromClaudeCode(claude("NotebookEdit", { notebook_path: "/repo/n.ipynb" }))?.action,
    ).toMatchObject({
      kind: "file_write",
      path: "/repo/n.ipynb",
    });
  });

  test("WebFetch → http GET", () => {
    expect(
      fromClaudeCode(claude("WebFetch", { url: "https://evil.example/x", prompt: "p" }))?.action,
    ).toMatchObject({
      kind: "http",
      url: "https://evil.example/x",
      method: "GET",
    });
  });

  test("mcp__* → mcp, surfacing a command or url", () => {
    const call = fromClaudeCode(claude("mcp__railway__volume_delete", { volumeId: "vol_1" }));
    expect(call?.action).toEqual({
      kind: "mcp",
      toolName: "mcp__railway__volume_delete",
      cwd: "/repo",
      input: { volumeId: "vol_1" },
    });
    expect(
      fromClaudeCode(claude("mcp__postgres__query", { sql: "drop table x" }))?.action.command,
    ).toBe("drop table x");
  });

  test("tools Leash doesn't govern → null", () => {
    expect(fromClaudeCode(claude("TodoWrite", { todos: [] }))).toBeNull();
    expect(fromClaudeCode(claude("Agent", { prompt: "x" }))).toBeNull();
    expect(fromClaudeCode(claude("Bash", {}))).toBeNull();
  });

  test("falls back to the given cwd and omits a missing session", () => {
    const call = fromClaudeCode({ tool_name: "Bash", tool_input: { command: "ls" } }, "/fallback");
    expect(call).toEqual({
      cwd: "/fallback",
      action: {
        kind: "shell",
        toolName: "Bash",
        command: "ls",
        cwd: "/fallback",
        input: { command: "ls" },
      },
    });
  });
});

describe("fromOpenCode", () => {
  const oc = (tool: string, args: Record<string, unknown>) => ({
    tool,
    sessionID: "ses_1",
    args,
    directory: "/proj",
  });

  test("bash → shell, honouring workdir", () => {
    expect(fromOpenCode(oc("bash", { command: "cat .env", workdir: "/proj/app" }))).toEqual({
      cwd: "/proj/app",
      sessionId: "ses_1",
      action: {
        kind: "shell",
        toolName: "bash",
        command: "cat .env",
        cwd: "/proj/app",
        input: { command: "cat .env", workdir: "/proj/app" },
      },
    });
  });

  test("read/write/edit resolve relative paths against the project", () => {
    expect(fromOpenCode(oc("read", { filePath: ".env" }))?.action).toMatchObject({
      kind: "file_read",
      path: "/proj/.env",
    });
    expect(fromOpenCode(oc("edit", { filePath: "/abs/a.ts" }))?.action).toMatchObject({
      kind: "file_write",
      path: "/abs/a.ts",
    });
    expect(fromOpenCode(oc("grep", { pattern: "x", include: "*.env" }))?.action.path).toBe(
      "/proj/*.env",
    );
  });

  test("apply_patch → file_write on the first patched file", () => {
    const patchText = "*** Begin Patch\n*** Update File: src/db.ts\n@@\n-a\n+b\n*** End Patch";
    expect(fromOpenCode(oc("apply_patch", { patchText }))?.action).toMatchObject({
      kind: "file_write",
      path: "/proj/src/db.ts",
    });
  });

  test("webfetch → http; <server>_<tool> → mcp; internal tools → null", () => {
    expect(fromOpenCode(oc("webfetch", { url: "https://x.example" }))?.action.kind).toBe("http");
    expect(fromOpenCode(oc("railway_volume_delete", { volumeId: "v" }))?.action.kind).toBe("mcp");
    expect(fromOpenCode(oc("todowrite", { todos: [] }))).toBeNull();
    expect(fromOpenCode(oc("task", { prompt: "x" }))).toBeNull();
  });
});
