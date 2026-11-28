"use client";

import { CheckIcon, CopyIcon } from "@leash/icons";
import { useState } from "react";
import { cn } from "./cn";

export interface Segment {
  text: string;
  hit: boolean;
}

/** Splits `text` into plain and highlighted runs. Overlapping matches merge; misses are ignored. */
export function splitHighlights(text: string, highlights: readonly string[] = []): Segment[] {
  const ranges: [number, number][] = [];
  const lower = text.toLowerCase();
  for (const raw of highlights) {
    const needle = raw.trim();
    if (!needle) continue;
    const exact = text.includes(needle);
    const haystack = exact ? text : lower;
    const n = exact ? needle : needle.toLowerCase();
    for (let i = haystack.indexOf(n); i >= 0; i = haystack.indexOf(n, i + n.length)) {
      ranges.push([i, i + n.length]);
    }
  }
  if (ranges.length === 0) return [{ text, hit: false }];
  ranges.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const r of ranges) {
    const last = merged.at(-1);
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else merged.push([r[0], r[1]]);
  }
  const out: Segment[] = [];
  let cursor = 0;
  for (const [start, end] of merged) {
    if (start > cursor) out.push({ text: text.slice(cursor, start), hit: false });
    out.push({ text: text.slice(start, end), hit: true });
    cursor = end;
  }
  if (cursor < text.length) out.push({ text: text.slice(cursor), hit: false });
  return out;
}

export type HighlightTone = "red" | "amber" | "green";

const markTone: Record<HighlightTone, string> = {
  red: "bg-red-300/70 text-red-1000 shadow-[inset_0_-1px_0_var(--ds-red-700)]",
  amber: "bg-amber-300/70 text-amber-1000 shadow-[inset_0_-1px_0_var(--ds-amber-700)]",
  green: "bg-green-300/70 text-green-1000 shadow-[inset_0_-1px_0_var(--ds-green-700)]",
};

export interface HighlightedTextProps {
  text: string;
  highlights?: readonly string[];
  tone?: HighlightTone;
  /**
   * For one-line previews: if the first highlight starts past this many characters, the text is
   * trimmed from the left (with an ellipsis) so the risky fragment stays visible.
   */
  focusWithin?: number;
  className?: string;
}

export function HighlightedText({
  text,
  highlights,
  tone = "red",
  focusWithin,
  className,
}: HighlightedTextProps) {
  let segments = splitHighlights(text, highlights);
  if (focusWithin !== undefined) {
    let offset = 0;
    const firstHit = segments.findIndex((s) => s.hit);
    for (const s of segments.slice(0, Math.max(firstHit, 0))) offset += s.text.length;
    if (firstHit > 0 && offset > focusWithin) {
      const cut = offset - Math.floor(focusWithin / 3);
      let seen = 0;
      segments = segments.flatMap((s) => {
        const start = seen;
        seen += s.text.length;
        if (seen <= cut) return [];
        return [{ ...s, text: start < cut ? s.text.slice(cut - start) : s.text }];
      });
      segments.unshift({ text: "…", hit: false });
    }
  }
  // Segments are positional: each one is keyed by where it starts in the text.
  let start = 0;
  const keyed = segments.map((s) => {
    const at = start;
    start += s.text.length;
    return { ...s, at };
  });
  return (
    <span className={className}>
      {keyed.map((s) =>
        s.hit ? (
          <mark
            key={s.at}
            className={cn(
              "rounded-[3px] px-px box-decoration-clone",
              // Short fragments never split mid-flag (e.g. a lone "-" before "-shadow-…").
              s.text.length <= 64 && "whitespace-nowrap",
              markTone[tone],
            )}
          >
            {s.text}
          </mark>
        ) : (
          <span key={s.at}>{s.text}</span>
        ),
      )}
    </span>
  );
}

export function CopyButton({ value, className }: { value: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      aria-label={copied ? "Copied" : "Copy"}
      title={copied ? "Copied" : "Copy"}
      onClick={() => {
        void navigator.clipboard?.writeText(value).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1400);
        });
      }}
      className={cn(
        "focus-ring inline-flex size-7 items-center justify-center rounded-md text-gray-900 transition-colors hover:bg-gray-alpha-200 hover:text-gray-1000",
        className,
      )}
    >
      {copied ? <CheckIcon size={14} className="text-green-900" /> : <CopyIcon size={14} />}
    </button>
  );
}

export interface CodeBlockProps {
  code: string;
  /** Fragments to mark, typically each finding's `evidence`. */
  highlights?: readonly string[];
  tone?: HighlightTone;
  /** Shell prompt shown before the first line. `false` for none (e.g. JSON). */
  prompt?: string | false;
  /** Small caption above the code, e.g. "Bash · ~/src/rentals-api". */
  caption?: string;
  copyable?: boolean;
  className?: string;
}

/** A command or payload in Geist Mono with the risky fragment marked. Wraps; never scrolls sideways. */
export function CodeBlock({
  code,
  highlights,
  tone = "red",
  prompt = "$",
  caption,
  copyable = true,
  className,
}: CodeBlockProps) {
  return (
    <div
      className={cn(
        "group relative overflow-hidden rounded-md bg-background-200 shadow-[0_0_0_1px_var(--ds-gray-alpha-400)]",
        className,
      )}
    >
      {caption ? (
        <div className="flex h-8 items-center justify-between border-b pr-1 pl-3 font-mono text-11 text-gray-900">
          <span className="truncate">{caption}</span>
          {copyable ? <CopyButton value={code} className="size-6" /> : null}
        </div>
      ) : null}
      <pre
        className={cn(
          "whitespace-pre-wrap px-3 py-2.5 [overflow-wrap:anywhere] font-mono text-12 text-gray-1000 leading-5",
          !caption && copyable && "pr-10",
        )}
      >
        {prompt ? <span className="mr-2 select-none text-gray-700">{prompt}</span> : null}
        <HighlightedText text={code} highlights={highlights} tone={tone} />
      </pre>
      {!caption && copyable ? (
        <CopyButton
          value={code}
          className="absolute top-1.5 right-1.5 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 max-md:opacity-100"
        />
      ) : null}
    </div>
  );
}
