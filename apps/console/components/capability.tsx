import { type CapabilityId, capabilities, type Finding } from "@leash/core";
import { cn, Tag } from "@leash/ui";
import { uniqueCapabilities } from "@/lib/format";

export function CapabilityChip({ id, className }: { id: CapabilityId; className?: string }) {
  const c = capabilities[id];
  return (
    <Tag title={c ? `${c.label} (${c.severity})` : id} className={className}>
      {id}
    </Tag>
  );
}

export function CapabilityChips({
  findings,
  className,
}: {
  findings: readonly Finding[];
  className?: string;
}) {
  const ids = uniqueCapabilities(findings);
  if (ids.length === 0) return <span className="text-13 text-gray-600">—</span>;
  return (
    <span className={cn("flex flex-wrap gap-1", className)}>
      {ids.map((id) => (
        <CapabilityChip key={id} id={id} />
      ))}
    </span>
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
