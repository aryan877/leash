/**
 * A quote-aware pre-pass over a shell script. It does the parts shell-quote can't: splits simple
 * commands on `&& || ; | & ( )` and newlines, lifts out `$(…)`, backticks and `<(…)` as separate
 * scripts (leaving a placeholder word behind), and attaches heredoc bodies to their command.
 * Word splitting and unquoting of each segment is left to shell-quote.
 */

export interface RawSegment {
  /** Exact source text of the simple command, for evidence. */
  text: string;
  /** What shell-quote parses: substitutions replaced by placeholders, heredoc markers removed. */
  parseText: string;
  /** Operator before this segment: "", "&&", "||", ";", "|", "&", "\n", "(", ")". */
  op: string;
  heredoc?: string;
}

export interface Script {
  segments: RawSegment[];
  /** Inner scripts of command and process substitutions; placeholder ids start at `firstId`. */
  subs: string[];
}

export const SUB_PREFIX = "__LEASH_SUB_";
const subToken = (n: number): string => `${SUB_PREFIX}${n}__`;
export const subIdsIn = (text: string): number[] =>
  [...text.matchAll(/__LEASH_SUB_(\d+)__/g)].map((m) => Number(m[1]));

/** Index of the `)` closing the `(` at `open`, honouring quotes and nesting. */
/** Nesting deeper than this is treated as unterminated (it is never real-world shell). */
const MAX_NEST = 200;

function matchParen(s: string, open: number, nest = 0): number {
  if (nest > MAX_NEST) return s.length;
  let depth = 0;
  for (let j = open; j < s.length; j++) {
    const ch = s[j];
    if (ch === "\\") {
      j++;
      continue;
    }
    if (ch === "'") {
      const e = s.indexOf("'", j + 1);
      if (e === -1) return s.length;
      j = e;
      continue;
    }
    if (ch === '"') {
      j = skipDouble(s, j, nest + 1);
      continue;
    }
    if (ch === "`") {
      j = backtickEnd(s, j);
      continue;
    }
    if (ch === "(") depth++;
    else if (ch === ")") {
      depth--;
      if (depth === 0) return j;
    }
  }
  return s.length;
}

function skipDouble(s: string, open: number, nest = 0): number {
  if (nest > MAX_NEST) return s.length;
  let k = open + 1;
  while (k < s.length && s[k] !== '"') {
    if (s[k] === "\\") k++;
    else if (s[k] === "$" && s[k + 1] === "(") k = matchParen(s, k + 1, nest + 1);
    k++;
  }
  return k;
}

function backtickEnd(s: string, open: number): number {
  let k = open + 1;
  while (k < s.length && s[k] !== "`") {
    if (s[k] === "\\") k++;
    k++;
  }
  return k;
}

function braceEnd(s: string, open: number): number {
  let depth = 0;
  for (let j = open; j < s.length; j++) {
    const ch = s[j];
    if (ch === "\\") j++;
    else if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return j;
    }
  }
  return s.length;
}

export function scanScript(input: string, firstId = 0): Script {
  const src = input;
  const n = src.length;
  const segments: RawSegment[] = [];
  const subs: string[] = [];
  const pending: { delim: string; strip: boolean; seg: number }[] = [];
  let buf = "";
  let segStart = 0;
  let op = "";
  let atWordStart = true;
  let i = 0;

  const flush = (end: number, nextOp: string): void => {
    const parseText = buf.trim();
    if (parseText) segments.push({ text: src.slice(segStart, end).trim(), parseText, op });
    if (parseText || nextOp !== "\n") op = nextOp;
    buf = "";
  };

  const sub = (inner: string): void => {
    buf += subToken(firstId + subs.length);
    subs.push(inner);
  };

  const dollarParen = (at: number): number => {
    if (src[at + 2] === "(") {
      const close = matchParen(src, at + 1);
      buf += "0";
      return close + 1;
    }
    const close = matchParen(src, at + 1);
    sub(src.slice(at + 2, close));
    return close + 1;
  };

  const backtick = (at: number): number => {
    const close = backtickEnd(src, at);
    sub(src.slice(at + 1, close).replace(/\\`/g, "`"));
    return close + 1;
  };

  const heredocBodies = (): void => {
    while (pending.length > 0) {
      const h = pending.shift();
      if (!h) break;
      const lines: string[] = [];
      while (i < n) {
        let e = src.indexOf("\n", i);
        if (e === -1) e = n;
        const line = src.slice(i, e);
        i = Math.min(n, e + 1);
        const cmp = h.strip ? line.replace(/^\t+/, "") : line;
        if (cmp.trim() === h.delim) break;
        lines.push(line);
      }
      const seg = segments[h.seg];
      if (seg) seg.heredoc = seg.heredoc ? `${seg.heredoc}\n${lines.join("\n")}` : lines.join("\n");
    }
  };

  while (i < n) {
    const c = src[i] as string;
    const next = src[i + 1];
    if (c === "\\") {
      if (next === "\n") buf += " ";
      else buf += src.slice(i, i + 2);
      i += 2;
      atWordStart = false;
      continue;
    }
    if (c === "'") {
      const e = src.indexOf("'", i + 1);
      const stop = e === -1 ? n : e + 1;
      buf += src.slice(i, stop);
      i = stop;
      atWordStart = false;
      continue;
    }
    if (c === "$" && next === "'") {
      let j = i + 2;
      while (j < n && src[j] !== "'") j += src[j] === "\\" ? 2 : 1;
      const stop = Math.min(n, j + 1);
      buf += src.slice(i, stop);
      i = stop;
      atWordStart = false;
      continue;
    }
    if (c === '"') {
      buf += '"';
      i++;
      while (i < n && src[i] !== '"') {
        if (src[i] === "\\") {
          buf += src.slice(i, i + 2);
          i += 2;
        } else if (src[i] === "$" && src[i + 1] === "(") i = dollarParen(i);
        else if (src[i] === "`") i = backtick(i);
        else {
          buf += src[i];
          i++;
        }
      }
      if (i < n) {
        buf += '"';
        i++;
      }
      atWordStart = false;
      continue;
    }
    if (c === "$" && next === "(") {
      i = dollarParen(i);
      atWordStart = false;
      continue;
    }
    if (c === "$" && next === "{") {
      const close = braceEnd(src, i + 1);
      buf += src.slice(i, close + 1);
      i = close + 1;
      atWordStart = false;
      continue;
    }
    if (c === "`") {
      i = backtick(i);
      atWordStart = false;
      continue;
    }
    if ((c === "<" || c === ">") && next === "(") {
      const close = matchParen(src, i + 1);
      sub(src.slice(i + 2, close));
      i = close + 1;
      atWordStart = false;
      continue;
    }
    if (c === "#" && atWordStart) {
      while (i < n && src[i] !== "\n") i++;
      continue;
    }
    if (c === "\n") {
      flush(i, "\n");
      i++;
      heredocBodies();
      segStart = i;
      atWordStart = true;
      continue;
    }
    if (c === "<" && next === "<" && src[i + 2] === "<") {
      buf += "<<<";
      i += 3;
      atWordStart = true;
      continue;
    }
    if (c === "<" && next === "<") {
      let j = i + 2;
      let strip = false;
      if (src[j] === "-") {
        strip = true;
        j++;
      }
      while (src[j] === " " || src[j] === "\t") j++;
      let delim = "";
      while (j < n && !/[\s;&|<>()]/.test(src[j] as string)) {
        const ch = src[j] as string;
        if (ch === "'" || ch === '"') {
          const e = src.indexOf(ch, j + 1);
          const stop = e === -1 ? n : e;
          delim += src.slice(j + 1, stop);
          j = stop + 1;
        } else if (ch === "\\") {
          delim += src[j + 1] ?? "";
          j += 2;
        } else {
          delim += ch;
          j++;
        }
      }
      if (delim) pending.push({ delim, strip, seg: segments.length });
      buf += " ";
      i = j;
      atWordStart = true;
      continue;
    }
    if ((c === "&" && next === "&") || (c === "|" && next === "|")) {
      flush(i, c + next);
      i += 2;
      segStart = i;
      atWordStart = true;
      continue;
    }
    if (c === "|" || c === ";") {
      flush(i, c);
      i += next === "&" || (c === ";" && next === ";") ? 2 : 1;
      segStart = i;
      atWordStart = true;
      continue;
    }
    if (c === "&") {
      const prev = buf[buf.length - 1];
      if (next === ">" || prev === ">" || prev === "<") {
        buf += c;
        i++;
        continue;
      }
      flush(i, "&");
      i++;
      segStart = i;
      atWordStart = true;
      continue;
    }
    if (c === "(" || c === ")") {
      flush(i, c);
      i++;
      segStart = i;
      atWordStart = true;
      continue;
    }
    buf += c;
    atWordStart = c === " " || c === "\t";
    i++;
  }
  flush(n, "");
  return { segments, subs };
}

/** Splits evidence text into raw words (quotes kept) so a flag and its value can be quoted exactly. */
function rawWords(text: string): { start: number; end: number; word: string }[] {
  const out: { start: number; end: number; word: string }[] = [];
  let i = 0;
  const n = text.length;
  while (i < n) {
    while (i < n && /\s/.test(text[i] as string)) i++;
    if (i >= n) break;
    const start = i;
    while (i < n && !/\s/.test(text[i] as string)) {
      const ch = text[i];
      if (ch === "\\") i += 2;
      else if (ch === "'") {
        const e = text.indexOf("'", i + 1);
        i = e === -1 ? n : e + 1;
      } else if (ch === '"') i = skipDouble(text, i) + 1;
      else if (ch === "`") i = backtickEnd(text, i) + 1;
      else if (ch === "$" && text[i + 1] === "(") i = matchParen(text, i + 1) + 1;
      else i++;
    }
    out.push({ start, end: Math.min(i, n), word: text.slice(start, Math.min(i, n)) });
  }
  return out;
}

/** The exact `--flag value` (or `--flag=value`) fragment of `text`, if present. */
export function flagFragment(text: string, flags: readonly string[]): string | undefined {
  const words = rawWords(text);
  for (let k = 0; k < words.length; k++) {
    const w = words[k];
    if (!w) continue;
    const bare = w.word.replace(/["']/g, "");
    for (const f of flags) {
      if (bare === f) {
        const v = words[k + 1];
        return v ? text.slice(w.start, v.end) : w.word;
      }
      if (bare.startsWith(`${f}=`)) return w.word;
    }
  }
  return undefined;
}
