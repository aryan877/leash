import type { AgentRef, AgentTool } from "@leash/core";
import { cn } from "@leash/ui";
import {
  CodeXml,
  Cpu,
  Diamond,
  type LucideIcon,
  MousePointer2,
  Plane,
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

/** Agents Leash can sit in front of. Generic monochrome glyphs, not the vendors' logos. */
const supported: { name: string; icon: LucideIcon }[] = [
  { name: "Claude Code", icon: Sparkle },
  { name: "Cursor", icon: MousePointer2 },
  { name: "Codex", icon: SquareTerminal },
  { name: "Gemini CLI", icon: Diamond },
  { name: "GitHub Copilot CLI", icon: Plane },
  { name: "OpenCode", icon: CodeXml },
];

export function WorksWith({ className }: { className?: string }) {
  return (
    <section
      aria-label="Works with"
      className={cn(
        "flex flex-col gap-3 rounded-lg bg-background-100 px-4 py-3.5 shadow-[0_0_0_1px_var(--ds-gray-alpha-400)] md:flex-row md:items-center md:gap-6",
        className,
      )}
    >
      <span className="shrink-0 font-medium text-11 text-gray-900 uppercase tracking-[0.06em]">
        Works with
      </span>
      <ul className="grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-3 md:flex md:flex-1 md:flex-wrap md:justify-between md:gap-x-6">
        {supported.map(({ name, icon: Icon }) => (
          <li key={name} className="flex items-center gap-2 text-13 text-gray-1000">
            <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-md bg-gray-100 shadow-[inset_0_0_0_1px_var(--ds-gray-alpha-400)]">
              <Icon className="size-3.5" strokeWidth={1.75} aria-hidden />
            </span>
            {name}
          </li>
        ))}
      </ul>
    </section>
  );
}
