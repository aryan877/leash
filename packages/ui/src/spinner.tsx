import { cn } from "./cn";

const bars = Array.from({ length: 12 }, (_, i) => i);

/** Geist's twelve-bar spinner. */
export function Spinner({ className }: { className?: string }) {
  return (
    <span
      role="status"
      aria-label="Loading"
      className={cn("relative inline-block size-4", className)}
    >
      {bars.map((i) => (
        <span
          key={i}
          className="absolute top-[37%] left-[44%] h-[8%] w-[24%] animate-spinner rounded-full bg-current"
          style={{
            transform: `rotate(${i * 30}deg) translate(146%)`,
            animationDelay: `${-1.2 + i * 0.1}s`,
          }}
        />
      ))}
    </span>
  );
}
