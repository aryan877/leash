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
