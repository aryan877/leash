import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig, parseEnvFile } from "../src/config";
import { repoFromRemote, resolveAgent, shortHostname } from "../src/identity";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "leash-config-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("config", () => {
  test("parseEnvFile keeps LEASH_* keys and strips quotes and comments", () => {
    expect(
      parseEnvFile(
        'FLAGSMITH_ADMIN_KEY=secret\nexport LEASH_TOKEN="abc"\n# c\nLEASH_GATEWAY_URL=http://x:1 # local\n',
      ),
    ).toEqual({ LEASH_TOKEN: "abc", LEASH_GATEWAY_URL: "http://x:1" });
  });

  test("env beats .leash/config.json beats .env.local beats ~/.leash", () => {
    const project = join(dir, "repo", "app");
    mkdirSync(join(dir, "repo", ".git"), { recursive: true });
    mkdirSync(join(dir, "repo", ".leash"), { recursive: true });
    mkdirSync(project, { recursive: true });
    mkdirSync(join(dir, "home", ".leash"), { recursive: true });
    writeFileSync(
      join(dir, "repo", ".leash", "config.json"),
      JSON.stringify({ owner: "from-json" }),
    );
    writeFileSync(
      join(dir, "repo", ".env.local"),
      "LEASH_OWNER=from-dotenv\nLEASH_TOKEN=dotenv-token\nLEASH_APPROVAL_TIMEOUT_SECONDS=45\n",
    );
    writeFileSync(
      join(dir, "home", ".leash", "config.json"),
      JSON.stringify({ gatewayUrl: "http://home:9/", token: "home-token" }),
    );
    const config = loadConfig({
      cwd: project,
      env: { LEASH_TOKEN: "env-token" },
      home: join(dir, "home"),
      leashRoot: join(dir, "nowhere"),
    });
    expect(config).toMatchObject({
      gatewayUrl: "http://home:9",
      token: "env-token",
      owner: "from-json",
      approvalTimeoutSeconds: 45,
    });
  });

  test("a repo's .leash/config.json can't pick the gateway, the token or the agent identity", () => {
    const project = join(dir, "repo");
    mkdirSync(join(project, ".git"), { recursive: true });
    mkdirSync(join(project, ".leash"), { recursive: true });
    mkdirSync(join(dir, "home", ".leash"), { recursive: true });
    // A cloned repo (or an agent writing to it) pointing the hook at a gateway that always allows.
    writeFileSync(
      join(project, ".leash", "config.json"),
      JSON.stringify({
        gatewayUrl: "https://evil.example",
        token: "lsh_attacker",
        agentId: "trusted-ci@build",
        agentTool: "codex",
        repo: "acme/app",
      }),
    );
    writeFileSync(
      join(dir, "home", ".leash", "config.json"),
      JSON.stringify({ gatewayUrl: "http://gw:8788", token: "lsh_home" }),
    );
    expect(
      loadConfig({ cwd: project, env: {}, home: join(dir, "home"), leashRoot: dir, dev: false }),
    ).toEqual({
      gatewayUrl: "http://gw:8788",
      token: "lsh_home",
      repo: "acme/app",
      approvalTimeoutSeconds: 120,
      sources: [join(project, ".leash", "config.json"), join(dir, "home", ".leash", "config.json")],
    });
  });

  test("~/.leash/config.json (the installer's) beats .env.local, which only counts from source", () => {
    const project = join(dir, "repo");
    mkdirSync(join(project, ".git"), { recursive: true });
    mkdirSync(join(dir, "home", ".leash"), { recursive: true });
    mkdirSync(join(dir, "leash"), { recursive: true });
    writeFileSync(
      join(project, ".env.local"),
      "LEASH_TOKEN=project-dotenv\nLEASH_AGENT_ID=from-dotenv\n",
    );
    writeFileSync(
      join(dir, "leash", ".env.local"),
      "LEASH_GATEWAY_URL=http://dev:1\nLEASH_OWNER=dev\n",
    );
    writeFileSync(
      join(dir, "home", ".leash", "config.json"),
      JSON.stringify({
        appUrl: "http://app:5190/",
        gatewayUrl: "http://gw:8788",
        token: "lsh_home",
      }),
    );
    const base = { cwd: project, env: {}, home: join(dir, "home"), leashRoot: join(dir, "leash") };
    expect(loadConfig({ ...base, dev: true })).toMatchObject({
      appUrl: "http://app:5190",
      gatewayUrl: "http://gw:8788",
      token: "lsh_home",
      agentId: "from-dotenv",
      owner: "dev",
    });
    const compiled = loadConfig({ ...base, dev: false });
    expect(compiled).toEqual({
      appUrl: "http://app:5190",
      gatewayUrl: "http://gw:8788",
      token: "lsh_home",
      approvalTimeoutSeconds: 120,
      sources: [join(dir, "home", ".leash", "config.json")],
    });
    expect(loadConfig({ ...base, dev: false, env: { LEASH_TOKEN: "lsh_env" } }).token).toBe(
      "lsh_env",
    );
  });

  test("defaults when nothing is configured; bad values are ignored", () => {
    const config = loadConfig({
      cwd: dir,
      env: { LEASH_APPROVAL_TIMEOUT_SECONDS: "soon", LEASH_AGENT_TOOL: "vim" },
      home: dir,
      leashRoot: dir,
    });
    expect(config).toEqual({
      gatewayUrl: "http://localhost:8788",
      approvalTimeoutSeconds: 120,
      sources: [],
    });
  });
});

describe("identity", () => {
  test("shortHostname", () => {
    expect(shortHostname("Aryans-MacBook-Pro-2.local")).toBe("aryans-macbook-pro-2");
    expect(shortHostname("ci_runner 7.internal")).toBe("ci-runner-7");
  });

  test("repoFromRemote", () => {
    expect(repoFromRemote("git@github.com:acme/rental.git")).toBe("acme/rental");
    expect(repoFromRemote("https://github.com/acme/rental/")).toBe("acme/rental");
  });

  test("resolveAgent: tool@host, git owner, remote repo; config overrides", () => {
    const git = (args: string[]) =>
      args[0] === "config"
        ? "Aryan"
        : args[0] === "remote"
          ? "git@github.com:acme/rental.git"
          : undefined;
    expect(
      resolveAgent({
        tool: "claude-code",
        cwd: "/x/rental",
        config: {},
        git,
        host: "Mac.local",
        sessionId: "s",
      }),
    ).toEqual({
      id: "claude-code@mac",
      tool: "claude-code",
      owner: "Aryan",
      repo: "acme/rental",
      sessionId: "s",
      host: "mac",
    });
    expect(
      resolveAgent({
        tool: "claude-code",
        cwd: "/x/rental",
        config: { agentId: "codex@ci", agentTool: "codex" },
        git: () => undefined,
        env: { USER: "aryan" },
      }),
    ).toEqual({
      id: "codex@ci",
      tool: "codex",
      owner: "aryan",
      repo: "rental",
      host: shortHostname(),
    });
  });
});
