// biome-ignore-all lint/performance/noDynamicNamespaceImportAccess: a dev-only gallery of every export
"use client";

import * as Icons from "@leash/icons";
import { type Icon, iconNames, LeashMark, LeashWordmark } from "@leash/icons";
import * as Illustrations from "@leash/icons/illustrations";
import {
  AgentMarkTile,
  AntigravityMark,
  ClaudeMark,
  CodexMark,
  CopilotMark,
  CursorMark,
  FlagsmithMark,
  GeminiMark,
  GenericAgentMark,
  GithubMark,
  type Mark,
  OpenCodeMark,
} from "@leash/icons/marks";
import { type ReactNode, useState } from "react";

const icons = iconNames.map((name) => [name, Icons[name] as Icon] as const);

const marks: [string, Mark, string?][] = [
  ["ClaudeMark", ClaudeMark, "claude-code"],
  ["CodexMark", CodexMark, "codex"],
  ["CursorMark", CursorMark, "cursor"],
  ["GeminiMark", GeminiMark, "gemini"],
  ["CopilotMark", CopilotMark, "copilot"],
  ["OpenCodeMark", OpenCodeMark, "opencode"],
  ["AntigravityMark", AntigravityMark, "antigravity"],
  ["GenericAgentMark", GenericAgentMark, "other"],
  ["GithubMark", GithubMark],
  ["FlagsmithMark", FlagsmithMark],
];

const illustrations = [
  Illustrations.NoSessionsIllustration,
  Illustrations.InboxZeroIllustration,
  Illustrations.NotConnectedIllustration,
  Illustrations.NoTokensIllustration,
];

function useCopy() {
  const [copied, setCopied] = useState<string | null>(null);
  return {
    copied,
    copy(name: string) {
      void navigator.clipboard?.writeText(name);
      setCopied(name);
      window.setTimeout(() => setCopied((c) => (c === name ? null : c)), 1200);
    },
  };
}

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="border-t border-[#1f1f1f] pt-6 pb-10">
      <div className="mb-5 flex items-baseline gap-3">
        <h2 className="text-[15px] font-semibold text-[#ededed]">{title}</h2>
        {note ? <p className="text-[12px] text-[#6f6f6f]">{note}</p> : null}
      </div>
      {children}
    </section>
  );
}

/** The selected icon at 192px over its 24-unit grid and keylines. */
function Inspector({ name, Glyph }: { name: string; Glyph: Icon }) {
  const cells = Array.from({ length: 25 }, (_, i) => i);
  return (
    <div className="sticky top-6 flex w-[264px] shrink-0 flex-col gap-4 self-start rounded-[12px] border border-[#1f1f1f] bg-[#0a0a0a] p-4">
      <div className="relative size-[232px]">
        <svg viewBox="0 0 24 24" className="absolute inset-0 size-full" aria-hidden>
          {cells.map((i) => (
            <g key={i} stroke={i % 3 === 0 ? "#262626" : "#161616"} strokeWidth={0.04}>
              <path d={`M${i} 0V24`} />
              <path d={`M0 ${i}H24`} />
            </g>
          ))}
          <g fill="none" stroke="#4c9aff" strokeOpacity={0.35} strokeWidth={0.05}>
            <circle cx={12} cy={12} r={9} />
            <rect x={3.75} y={3.75} width={16.5} height={16.5} rx={3} />
            <rect x={5.25} y={3} width={13.5} height={18} rx={2.25} />
            <rect x={3} y={5.25} width={18} height={13.5} rx={2.25} />
          </g>
        </svg>
        <Glyph size={232} className="relative text-[#ededed]" strokeWidth={1.5} />
      </div>
      <div className="flex items-end justify-between">
        <div>
          <p className="font-mono text-[12.5px] text-[#ededed]">{name}</p>
          <p className="text-[12px] text-[#6f6f6f]">{Glyph.iconName}</p>
        </div>
        <div className="flex items-end gap-3 text-[#ededed]">
          <Glyph size={16} />
          <Glyph size={20} />
          <Glyph size={24} />
        </div>
      </div>
      <div className="flex items-center gap-3 rounded-[8px] bg-white px-3 py-2 text-black">
        <Glyph size={16} />
        <Glyph size={20} />
        <Glyph size={24} />
        <span className="text-[12px] text-[#555]">on light</span>
      </div>
    </div>
  );
}

export function IconGallery({ zoom = false }: { zoom?: boolean }) {
  const { copied, copy } = useCopy();
  const [sheet, setSheet] = useState(zoom);
  const [selected, setSelected] = useState<string>("SearchIcon");
  const [filter, setFilter] = useState("");
  const shown = icons.filter(([name]) => name.toLowerCase().includes(filter.toLowerCase()));
  const Selected =
    (Icons[selected as (typeof iconNames)[number]] as Icon | undefined) ?? Icons.SearchIcon;

  return (
    <main className="min-h-dvh bg-black px-10 py-8 text-[13px] text-[#a1a1a1]">
      <header className="mb-8 flex items-center gap-4">
        <LeashWordmark size={22} style={{ color: "#ededed" }} />
        <span className="font-mono text-[12.5px] text-[#6f6f6f]">@leash/icons · dev gallery</span>
        <span className="ml-auto text-[12px] text-[#6f6f6f]">
          {icons.length} icons · {marks.length} marks · {illustrations.length} illustrations
        </span>
      </header>

      <Section title="UI icons" note="16 / 20 / 24 px. Click to copy the export name and inspect.">
        <div className="mb-4 flex items-center gap-2 rounded-[8px] border border-[#1f1f1f] bg-[#0a0a0a] px-3 py-2 focus-within:border-[#2a2a2a]">
          <Icons.SearchIcon className="text-[#6f6f6f]" />
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter icons"
            className="w-full bg-transparent text-[13px] text-[#ededed] outline-none placeholder:text-[#6f6f6f]"
          />
        </div>
        <div className="flex gap-6">
          <div className="grid flex-1 grid-cols-[repeat(auto-fill,minmax(148px,1fr))] content-start overflow-hidden rounded-[12px] border-t border-l border-[#1f1f1f]">
            {shown.map(([name, Glyph]) => (
              <button
                type="button"
                key={name}
                onClick={() => {
                  copy(name);
                  setSelected(name);
                }}
                className={`group flex flex-col items-center gap-3 border-r border-b border-[#1f1f1f] bg-black px-2 pt-5 pb-3 transition-colors duration-150 ease-out hover:bg-[#111] ${
                  selected === name ? "bg-[#151515]" : ""
                }`}
              >
                <span className="flex h-6 items-end gap-4 text-[#ededed]">
                  <Glyph size={16} />
                  <Glyph size={20} />
                  <Glyph size={24} />
                </span>
                <span className="w-full truncate text-center font-mono text-[11px] text-[#6f6f6f] group-hover:text-[#a1a1a1]">
                  {copied === name ? "copied" : name.replace(/Icon$/, "")}
                </span>
              </button>
            ))}
          </div>
          <Inspector name={selected} Glyph={Selected} />
        </div>
        <div className="mt-4 flex items-center gap-3 text-[12px] text-[#6f6f6f]">
          <Icons.LoaderIcon className="text-[#ededed] motion-safe:animate-spin" />
          <span>
            LoaderIcon with <code className="font-mono">motion-safe:animate-spin</code>
          </span>
          <span className="ml-6 flex items-center gap-3">
            <Icons.CircleDotIcon className="text-[#4c9aff]" /> running
            <Icons.CircleDashedIcon className="text-[#f5a524]" /> waiting
            <Icons.CheckCircleIcon className="text-[#3ecf8e]" /> allowed
            <Icons.BanIcon className="text-[#ff5f57]" /> blocked
          </span>
        </div>
      </Section>

      <Section
        title="4× sheet"
        note="Every icon at 72px on its 24-unit grid, for checking curves and keylines."
      >
        <button
          type="button"
          onClick={() => setSheet((v) => !v)}
          className="mb-4 rounded-[8px] border border-[#2a2a2a] px-3 py-1.5 text-[12px] text-[#ededed] hover:bg-[#151515]"
        >
          {sheet ? "Hide sheet" : "Show sheet"}
        </button>
        {sheet ? (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(104px,1fr))] gap-3">
            {icons.map(([name, Glyph]) => (
              <div key={name} className="flex flex-col items-center gap-1.5">
                <div className="relative size-[72px]">
                  <svg viewBox="0 0 24 24" className="absolute inset-0 size-full" aria-hidden>
                    <path
                      d="M0 0h24v24H0zM3 0v24M6 0v24M9 0v24M12 0v24M15 0v24M18 0v24M21 0v24M0 3h24M0 6h24M0 9h24M0 12h24M0 15h24M0 18h24M0 21h24"
                      fill="none"
                      stroke="#1c1c1c"
                      strokeWidth={0.08}
                    />
                  </svg>
                  <Glyph size={72} className="relative text-[#ededed]" />
                </div>
                <span className="font-mono text-[10px] text-[#6f6f6f]">
                  {name.replace(/Icon$/, "")}
                </span>
              </div>
            ))}
          </div>
        ) : null}
      </Section>

      <Section
        title="Agent marks"
        note="color and mono at 16 / 24 / 40, then AgentMarkTile at 20 / 28 / 40."
      >
        <div className="overflow-hidden rounded-[12px] border border-[#1f1f1f]">
          {marks.map(([name, Glyph, tool]) => (
            <button
              type="button"
              key={name}
              onClick={() => copy(name)}
              className="grid w-full grid-cols-[180px_1fr_1fr_1fr] items-center gap-6 border-b border-[#1f1f1f] bg-black px-4 py-3 text-left last:border-b-0 hover:bg-[#0a0a0a]"
            >
              <span className="font-mono text-[12px] text-[#a1a1a1]">
                {copied === name ? "copied" : name}
              </span>
              <span className="flex items-center gap-4">
                <Glyph size={16} />
                <Glyph size={24} />
                <Glyph size={40} />
              </span>
              <span className="flex items-center gap-4 text-[#ededed]">
                <Glyph size={16} variant="mono" />
                <Glyph size={24} variant="mono" />
                <Glyph size={40} variant="mono" />
              </span>
              <span className="flex items-center gap-3">
                <AgentMarkTile tool={tool} mark={Glyph} size={20} />
                <AgentMarkTile tool={tool} mark={Glyph} size={28} />
                <AgentMarkTile tool={tool} mark={Glyph} size={40} />
                <AgentMarkTile tool={tool} mark={Glyph} size={28} variant="mono" />
              </span>
            </button>
          ))}
        </div>
      </Section>

      <Section title="Leash" note="LeashMark (stroke 2), tile, and LeashWordmark.">
        <div className="flex flex-wrap items-end gap-8 text-[#ededed]">
          <LeashMark size={16} />
          <LeashMark size={20} />
          <LeashMark size={24} />
          <LeashMark size={32} />
          <LeashMark size={48} />
          <LeashMark size={96} />
          <LeashMark size={32} tile />
          <LeashMark size={64} tile />
          <div className="flex flex-col gap-4">
            <LeashWordmark size={16} />
            <LeashWordmark size={20} />
            <LeashWordmark size={28} />
          </div>
        </div>
      </Section>

      <Section title="Illustrations" note="120×80, currentColor plus one accent.">
        <div className="grid grid-cols-4 gap-4">
          {illustrations.map((Art) => (
            <button
              type="button"
              key={Art.displayName}
              onClick={() => copy(Art.displayName)}
              className="flex flex-col items-center gap-3 rounded-[12px] border border-[#1f1f1f] bg-[#0a0a0a] p-6 text-[#6f6f6f] hover:bg-[#111]"
            >
              <Art width={240} />
              <Art />
              <span className="font-mono text-[11px]">
                {copied === Art.displayName ? "copied" : Art.displayName}
              </span>
            </button>
          ))}
        </div>
      </Section>
    </main>
  );
}
