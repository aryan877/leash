import { cn } from "@leash/ui";

/** The Leash mark: a cursive ℓ: the loop is the handle, the tail is the cord, the ring is the clasp. */
export function LeashMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.1}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cn("size-5", className)}
      aria-hidden
    >
      <path d="M3.5 20.5c4-1 8.5-6.6 9.6-11.6.7-3.2-.3-5.4-2.1-5.4-2.2 0-3.2 3.1-3.2 6.9 0 4.9 1.7 9.1 5.4 9.1h3.3" />
      <circle cx="19.3" cy="19.5" r="1.6" />
    </svg>
  );
}

export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2 text-gray-1000", className)}>
      <LeashMark />
      <span className="font-semibold text-16 tracking-[-0.02em]">Leash</span>
    </span>
  );
}
