import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { type HookName, hookNames } from "./agents";
import { configPath, installedCommand, isInstalled, userConfigPath } from "./install";

/** Files that show a repo is worked on with a given agent. AGENTS.md is shared by several. */
const SIGNALS: Record<HookName, string[]> = {
  "claude-code": [".claude", "CLAUDE.md", ".mcp.json"],
  codex: [".codex", "AGENTS.md"],
  cursor: [".cursor", ".cursorrules", ".cursorignore"],
  gemini: [".gemini", "GEMINI.md"],
  copilot: [
    ".github/copilot-instructions.md",
    ".github/hooks",
    ".github/copilot",
    ".github/instructions",
  ],
  opencode: [".opencode", "opencode.json", "opencode.jsonc", "AGENTS.md"],
};

/** The agent's CLI, if it's on PATH. */
const BINARIES: Record<HookName, string[]> = {
  "claude-code": ["claude"],
  codex: ["codex"],
  cursor: ["cursor-agent", "cursor"],
  gemini: ["gemini"],
  copilot: ["copilot"],
  opencode: ["opencode"],
};

export interface DetectedAgent {
  agent: HookName;
  /** Repo files that point at this agent. */
  signals: string[];
  /** Its CLI is installed on this machine. */
  onPath: boolean;
  /** Leash's hook is already in the project config. */
  leash: boolean;
  config: string;
}

export function detectAgents(
  projectDir: string,
  which: (bin: string) => string | null = Bun.which,
): DetectedAgent[] {
  return hookNames.map((agent) => ({
    agent,
    signals: SIGNALS[agent].filter((f) => existsSync(join(projectDir, f))),
    onPath: BINARIES[agent].some((b) => which(b) !== null),
    leash: isInstalled(agent, projectDir),
    config: configPath(agent, projectDir),
  }));
}

/**
 * The agents on this machine, for user-level installs: their CLI is on PATH, or their config
 * folder exists (~/.claude, ~/.cursor, ~/.codex, ~/.gemini, ~/.copilot, ~/.config/opencode).
 */
export function detectUserAgents(
  home: string,
  which: (bin: string) => string | null = Bun.which,
  env: Record<string, string | undefined> = process.env,
): DetectedAgent[] {
  return hookNames.map((agent) => {
    const config = userConfigPath(agent, home, env);
    // The agent's own folder: ~/.copilot for ~/.copilot/hooks/leash.json, and so on.
    const folder =
      agent === "copilot" || agent === "opencode" ? dirname(dirname(config)) : dirname(config);
    return {
      agent,
      signals: existsSync(folder) ? [folder] : [],
      onPath: BINARIES[agent].some((b) => which(b) !== null),
      leash: installedCommand(agent, config) !== undefined,
      config,
    };
  });
}

/** Agents worth putting on a Leash: signals in the repo, or already hooked. */
export const inUse = (agents: DetectedAgent[]) =>
  agents.filter((a) => a.signals.length > 0 || a.leash);

/** User-level: installed on this machine, or already hooked. */
export const onMachine = (agents: DetectedAgent[]) =>
  agents.filter((a) => a.signals.length > 0 || a.onPath || a.leash);
