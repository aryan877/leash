import type { AgentRef, AgentTool } from "@leash/core";
import { cn } from "@leash/ui";
import {
  CodeXml,
  Cpu,
  type LucideIcon,
  MousePointer2,
  Sparkle,
  SquareTerminal,
} from "lucide-react";
import { agentName, toolLabels } from "@/lib/format";

const icons: Record<AgentTool, LucideIcon> = {
  "claude-code": Sparkle,
  codex: SquareTerminal,
  opencode: CodeXml,
  cursor: MousePointer2,
  other: Cpu,
};

export function ToolIcon({ tool, className }: { tool: AgentTool; className?: string }) {
  const Icon = icons[tool] ?? Cpu;
  return (
    <span
      title={toolLabels[tool]}
      className={cn(
        "inline-flex size-6 shrink-0 items-center justify-center rounded-md bg-gray-100 text-gray-1000 shadow-[inset_0_0_0_1px_var(--ds-gray-alpha-400)]",
        className,
      )}
    >
      <Icon className="size-3.5" strokeWidth={1.75} aria-hidden />
    </span>
  );
}

/** Tool icon + `name@host` in mono, with optional owner · repo underneath. */
export function AgentLabel({
  agent,
  meta = false,
  className,
}: {
  agent: Pick<AgentRef, "id" | "tool" | "owner" | "repo">;
  meta?: boolean;
  className?: string;
}) {
  const { name, host } = agentName(agent.id);
  return (
    <span className={cn("flex min-w-0 max-w-full items-center gap-2", className)} title={agent.id}>
      <ToolIcon tool={agent.tool} />
      <span className="min-w-0 flex-1 overflow-hidden">
        <span className="block truncate font-mono text-12">
          <span className="text-gray-1000">{name}</span>
          <span className="text-gray-800">{host}</span>
        </span>
        {meta && (agent.repo || agent.owner) ? (
          <span className="block truncate text-12 text-gray-800">
            {[agent.owner, agent.repo].filter(Boolean).join(" · ")}
          </span>
        ) : null}
      </span>
    </span>
  );
}
