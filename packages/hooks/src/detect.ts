import { existsSync } from "node:fs";
import { join } from "node:path";
import { type HookName, hookNames } from "./agents";
import { configPath, isInstalled } from "./install";

/** Files that show a repo is worked on with a given agent. AGENTS.md is shared by several. */
const SIGNALS: Record<HookName, string[]> = {
  "claude-code": [".claude", "CLAUDE.md", ".mcp.json"],
  codex: [".codex", "AGENTS.md"],
  cursor: [".cursor", ".cursorrules", ".cursorignore"],
  gemini: [".gemini", "GEMINI.md"],
  copilot: [".github/copilot-instructions.md", ".github/hooks", ".github/copilot", ".github/instructions"],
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

export function detectAgents(projectDir: string, which: (bin: string) => string | null = Bun.which): DetectedAgent[] {
  return hookNames.map((agent) => ({
    agent,
    signals: SIGNALS[agent].filter((f) => existsSync(join(projectDir, f))),
    onPath: BINARIES[agent].some((b) => which(b) !== null),
    leash: isInstalled(agent, projectDir),
    config: configPath(agent, projectDir),
  }));
}

/** Agents worth putting on a Leash: signals in the repo, or already hooked. */
export const inUse = (agents: DetectedAgent[]) => agents.filter((a) => a.signals.length > 0 || a.leash);
