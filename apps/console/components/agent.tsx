import type { AgentRef } from "@leash/core";
import {
  AgentMarkTile,
  agentMark,
  agentToolLabels,
  type AgentTool as MarkTool,
} from "@leash/icons/marks";
import { cn } from "@leash/ui";
import { agentName } from "@/lib/format";

type AgentLike = Pick<AgentRef, "id" | "tool"> &
  Partial<Pick<AgentRef, "host" | "repo" | "branch" | "owner">>;

/**
 * Which mark an agent wears. The contract's tool enum is narrow ("other" covers Gemini CLI,
 * Copilot CLI, Antigravity…), so the identity's tool prefix decides when the tool says "other".
 */
export function markTool(agent: Pick<AgentRef, "id" | "tool">): MarkTool {
  if (agent.tool !== "other") return agent.tool as MarkTool;
  const prefix = agentName(agent.id).name.toLowerCase();
  if (prefix.startsWith("gemini")) return "gemini" as MarkTool;
  if (prefix.startsWith("copilot")) return "copilot" as MarkTool;
  if (prefix.startsWith("antigravity")) return "antigravity" as MarkTool;
  return "other" as MarkTool;
}

export const toolLabel = (agent: Pick<AgentRef, "id" | "tool">) =>
  agentToolLabels[markTool(agent)] ?? "Agent";

/** The agent's mark in a bordered tile (20 in lists, 28 in headers, 40 in the inspector). */
export function AgentTile({
  agent,
  size = 20,
}: {
  agent: Pick<AgentRef, "id" | "tool">;
  size?: 20 | 28 | 40;
}) {
  return <AgentMarkTile tool={markTool(agent)} size={size} />;
}

/** The bare mark, for dense rows. */
export function AgentGlyph({
  agent,
  size = 16,
  className,
}: {
  agent: Pick<AgentRef, "id" | "tool">;
  size?: number;
  className?: string;
}) {
  const Mark = agentMark(markTool(agent));
  return <Mark size={size} className={className} />;
}

/** Mark + `name@host` in mono, with optional owner · repo underneath. */
export function AgentLabel({
  agent,
  meta = false,
  className,
}: {
  agent: AgentLike;
  meta?: boolean;
  className?: string;
}) {
  const { name, host } = agentName(agent.id);
  return (
    <span className={cn("flex min-w-0 max-w-full items-center gap-2", className)} title={agent.id}>
      <AgentTile agent={agent} />
      <span className="min-w-0 flex-1 overflow-hidden">
        <span className="block truncate font-mono text-mono">
          <span className="text-fg">{name}</span>
          <span className="text-fg-3">{host}</span>
        </span>
        {meta && (agent.repo || agent.owner) ? (
          <span className="block truncate text-12 text-fg-3">
            {[agent.owner, agent.repo, agent.branch].filter(Boolean).join(" · ")}
          </span>
        ) : null}
      </span>
    </span>
  );
}

const supported: { tool: MarkTool; name: string }[] = [
  { tool: "claude-code" as MarkTool, name: "Claude Code" },
  { tool: "cursor" as MarkTool, name: "Cursor" },
  { tool: "codex" as MarkTool, name: "Codex" },
  { tool: "gemini" as MarkTool, name: "Gemini CLI" },
  { tool: "copilot" as MarkTool, name: "GitHub Copilot CLI" },
  { tool: "opencode" as MarkTool, name: "OpenCode" },
];

/** Agents Leash can sit in front of (nominative use of each mark). */
export function WorksWith({ className }: { className?: string }) {
  return (
    <section
      aria-label="Works with"
      className={cn(
        "flex flex-col gap-3 rounded-xl bg-panel px-4 py-3.5 shadow-[inset_0_0_0_1px_var(--ds-gray-400)] md:flex-row md:items-center md:gap-6",
        className,
      )}
    >
      <span className="shrink-0 font-medium text-11 text-fg-3 uppercase tracking-[0.06em]">
        Works with
      </span>
      <ul className="grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-3 md:flex md:flex-1 md:flex-wrap md:justify-between md:gap-x-6">
        {supported.map(({ tool, name }) => (
          <li key={name} className="flex items-center gap-2 text-13 text-fg">
            <AgentMarkTile tool={tool} size={20} />
            {name}
          </li>
        ))}
      </ul>
    </section>
  );
}
