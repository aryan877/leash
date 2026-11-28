import { type CapabilityId, capabilities } from "@leash/core";
import { ArrowUpRightIcon } from "@leash/icons";
import { cn, Tag } from "@leash/ui";

export function CapabilityChip({ id, className }: { id: CapabilityId; className?: string }) {
  const c = capabilities[id];
  return (
    <Tag title={c ? `${c.label} (${c.severity})` : id} className={className}>
      {id}
    </Tag>
  );
}

export function SeverityBadge({ severity }: { severity: "high" | "critical" }) {
  return (
    <span
      className={cn(
        "inline-flex h-5 shrink-0 items-center gap-1 rounded-full px-1.5 font-medium text-11",
        severity === "critical"
          ? "text-gray-1000 shadow-[inset_0_0_0_1px_var(--ds-gray-alpha-600)]"
          : "text-gray-900 shadow-[inset_0_0_0_1px_var(--ds-gray-alpha-400)]",
      )}
    >
      {severity === "critical" ? "Critical" : "High"}
    </span>
  );
}

/** A Flagsmith flag key in small mono, with a deep link to it when there is one. */
export function FlagKey({ flag, href }: { flag: string; href?: string }) {
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-2 text-12 text-fg-3">
      <code className="truncate font-mono">{flag}</code>
      {href ? (
        <a
          href={href}
          target="_blank"
          rel="noreferrer"
          className="focus-ring inline-flex items-center gap-0.5 rounded-sm transition-colors hover:text-fg"
        >
          Flagsmith
          <ArrowUpRightIcon size={12} />
        </a>
      ) : null}
    </span>
  );
}
