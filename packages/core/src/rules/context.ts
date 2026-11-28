import type { CapabilityId, Severity } from "../capabilities";
import type { Finding } from "../types";

/** The classify context, normalised once per call. */
export interface Ctx {
  /** Lower-cased production markers. */
  markers: readonly string[];
  /** Normalised allowlisted domains. */
  allow: readonly string[];
  protectedBranches: readonly string[];
}

const isLetter = (ch: string | undefined): boolean =>
  ch !== undefined && ((ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z"));
const isUpper = (ch: string | undefined): boolean => ch !== undefined && ch >= "A" && ch <= "Z";
const isLower = (ch: string | undefined): boolean => ch !== undefined && ch >= "a" && ch <= "z";

/**
 * True when `text` contains one of `markers` as a word: "PROD_DATABASE_URL", "db.prod.acme.com",
 * "app-prod" and "prodDb" match "prod"; "products", "preprod" and "reproduce" do not.
 */
export function hasMarker(text: string | undefined, markers: readonly string[]): boolean {
  if (!text) return false;
  const lower = text.toLowerCase();
  for (const m of markers) {
    if (!m) continue;
    let at = lower.indexOf(m);
    while (at !== -1) {
      if (wordEdges(text, at, m)) return true;
      at = lower.indexOf(m, at + 1);
    }
  }
  return false;
}

function wordEdges(text: string, at: number, m: string): boolean {
  const end = at + m.length;
  if (isLetter(m[0])) {
    const prev = text[at - 1];
    if (isLetter(prev) && !(isLower(prev) && isUpper(text[at]))) return false;
  }
  if (isLetter(m[m.length - 1])) {
    const next = text[end];
    if (isLetter(next) && !(isLower(text[end - 1]) && isUpper(next))) return false;
  }
  return true;
}

/** Words that say "this is not production". */
export const nonProdMarkers = [
  "staging",
  "stage",
  "stg",
  "dev",
  "development",
  "test",
  "testing",
  "local",
  "localhost",
  "127.0.0.1",
  "sandbox",
  "preview",
  "qa",
];

export function normDomain(raw: string): string {
  let s = raw.trim().toLowerCase();
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
  s = s.replace(/^[^@/]*@/, "");
  s = s.replace(/^\*\./, "").replace(/^\./, "");
  s = s.split("/")[0] ?? "";
  if (!s.startsWith("[")) s = s.replace(/:\d+$/, "");
  return s.replace(/\.$/, "");
}

function isLoopback(host: string): boolean {
  return (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.startsWith("127.") ||
    host === "::1" ||
    host === "[::1]" ||
    host === "0.0.0.0" ||
    host === "host.docker.internal"
  );
}

export function hostAllowed(host: string, allow: readonly string[]): boolean {
  const h = normDomain(host);
  if (!h) return false;
  if (isLoopback(h)) return true;
  return allow.some((d) => d !== "" && (h === d || h.endsWith(`.${d}`)));
}

/** `volumeInstanceDelete` → volume, instance, delete; `railway-cleanup.sh` → railway, cleanup, sh. */
export const splitWords = (s: string): string[] =>
  s
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

/** Shell default values: `${API:-https://x}/v2` → `https://x/v2`. */
export const expandDefaults = (s: string): string =>
  s.replace(/\$\{[A-Za-z_][A-Za-z0-9_]*:?[-=+]([^}]*)\}/g, "$1");

export function short(text: string, max = 80): string {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

/** Evidence is an exact fragment; very long fragments are cut, never rewritten. */
export function clip(text: string, max = 300): string {
  const t = text.trim();
  return t.length > max ? t.slice(0, max) : t;
}

/** Findings keyed by (capability, rule); a later critical hit upgrades an earlier high one. */
export class Findings {
  readonly #byKey = new Map<string, Finding>();

  add(f: Finding): void {
    const key = `${f.capability}\u0000${f.rule}`;
    const prev = this.#byKey.get(key);
    if (!prev || (prev.severity === "high" && f.severity === "critical")) this.#byKey.set(key, f);
  }

  emit(
    capability: CapabilityId,
    severity: Severity,
    rule: string,
    summary: string,
    evidence: string,
  ): void {
    this.add({ capability, severity, rule, summary, evidence: clip(evidence) });
  }

  has(capability: CapabilityId): boolean {
    for (const f of this.#byKey.values()) if (f.capability === capability) return true;
    return false;
  }

  hasRule(rule: string): boolean {
    for (const f of this.#byKey.values()) if (f.rule === rule) return true;
    return false;
  }

  list(): Finding[] {
    const all = [...this.#byKey.values()];
    return [
      ...all.filter((f) => f.severity === "critical"),
      ...all.filter((f) => f.severity !== "critical"),
    ];
  }
}
