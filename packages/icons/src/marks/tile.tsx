import type { CSSProperties, ReactElement } from "react";
import {
  AntigravityMark,
  ClaudeMark,
  CodexMark,
  CopilotMark,
  CursorMark,
  GeminiMark,
  GenericAgentMark,
  OpenCodeMark,
} from "./agents.tsx";
import type { Mark, MarkVariant } from "./mark.tsx";

/** The coding agents Leash knows a mark for. Anything else renders the generic mark. */
export const agentTools = [
  "claude-code",
  "codex",
  "opencode",
  "cursor",
  "gemini",
  "copilot",
  "antigravity",
  "other",
] as const;

export type AgentTool = (typeof agentTools)[number];

export const agentToolLabels: Record<AgentTool, string> = {
  "claude-code": "Claude Code",
  codex: "Codex",
  opencode: "OpenCode",
  cursor: "Cursor",
  gemini: "Gemini CLI",
  copilot: "GitHub Copilot",
  antigravity: "Antigravity",
  other: "Agent",
};

const marks: Record<AgentTool, Mark> = {
  "claude-code": ClaudeMark,
  codex: CodexMark,
  opencode: OpenCodeMark,
  cursor: CursorMark,
  gemini: GeminiMark,
  copilot: CopilotMark,
  antigravity: AntigravityMark,
  other: GenericAgentMark,
};

/** The mark component for a tool id; unknown ids get `GenericAgentMark`. */
export function agentMark(tool: AgentTool | (string & {})): Mark {
  return marks[tool as AgentTool] ?? GenericAgentMark;
}

export interface AgentMarkTileProps {
  /** Which agent to show. Ignored when `mark` is given. */
  tool?: AgentTool | (string & {});
  /** Any mark component (e.g. `GithubMark`) instead of a tool id. */
  mark?: Mark;
  /** Tile edge in px: 20 (rows), 28 (headers), 40 (inspector, empty states). Default 28. */
  size?: 20 | 28 | 40;
  variant?: MarkVariant;
  /** Accessible name; defaults to the tool's label. Pass `""` to make the tile decorative. */
  title?: string;
  className?: string;
  style?: CSSProperties;
}

const radius = { 20: 6, 28: 8, 40: 11 } as const;

/**
 * A rounded tile with a hairline border and a faint top light, holding a mark at 60%.
 * Styled inline so it needs no CSS from the host app; override with `className`/`style`.
 */
export function AgentMarkTile({
  tool = "other",
  mark,
  size = 28,
  variant = "color",
  title,
  className,
  style,
}: AgentMarkTileProps): ReactElement {
  const Glyph = mark ?? agentMark(tool);
  const label = title ?? agentToolLabels[tool as AgentTool] ?? tool;
  const a11y = label
    ? ({ role: "img", "aria-label": label, title: label } as const)
    : ({ "aria-hidden": true } as const);
  return (
    <span
      {...a11y}
      data-agent-tile={tool}
      className={className ? `leash-agent-tile ${className}` : "leash-agent-tile"}
      style={{
        display: "inline-flex",
        flexShrink: 0,
        alignItems: "center",
        justifyContent: "center",
        width: size,
        height: size,
        borderRadius: radius[size],
        background: "linear-gradient(180deg, #161616 0%, #0e0e0e 100%)",
        boxShadow:
          "inset 0 0 0 1px rgba(255,255,255,0.08), inset 0 1px 0 rgba(255,255,255,0.06), 0 1px 2px rgba(0,0,0,0.4)",
        color: "#ededed",
        ...style,
      }}
    >
      <Glyph size={Math.round(size * 0.6)} variant={variant} />
    </span>
  );
}
