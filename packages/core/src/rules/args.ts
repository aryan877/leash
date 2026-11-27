/** Small getopt-style helpers shared by the CLI rules. */

export interface ArgSpec {
  /** Short option letters that take a value (`-X POST`, `-XPOST`). */
  short?: string;
  /** Short letters whose value must be attached (`mysql -psecret`); alone they take nothing. */
  attached?: string;
  /** Long options that take a value as the next word (`--host db`). `--host=db` always works. */
  long?: readonly string[];
}

export interface Parsed {
  pos: string[];
  /** [option as written, value] in order. */
  opts: [string, string][];
  flags: Set<string>;
}

export function parseArgs(args: readonly string[], spec: ArgSpec = {}): Parsed {
  const pos: string[] = [];
  const opts: [string, string][] = [];
  const flags = new Set<string>();
  const long = new Set(spec.long ?? []);
  const short = spec.short ?? "";
  const attached = spec.attached ?? "";
  for (let i = 0; i < args.length; i++) {
    const a = args[i] as string;
    if (a === "--") {
      pos.push(...args.slice(i + 1));
      break;
    }
    if (a.startsWith("--") && a.length > 2) {
      const eq = a.indexOf("=");
      if (eq > 0) opts.push([a.slice(0, eq), a.slice(eq + 1)]);
      else if (long.has(a)) {
        opts.push([a, args[i + 1] ?? ""]);
        i++;
      } else flags.add(a);
      continue;
    }
    if (a.startsWith("-") && a.length > 1) {
      for (let k = 1; k < a.length; k++) {
        const ch = a[k] as string;
        if (short.includes(ch) || attached.includes(ch)) {
          const rest = a.slice(k + 1);
          if (rest) opts.push([`-${ch}`, rest]);
          else if (attached.includes(ch)) flags.add(`-${ch}`);
          else {
            opts.push([`-${ch}`, args[i + 1] ?? ""]);
            i++;
          }
          break;
        }
        flags.add(`-${ch}`);
      }
      continue;
    }
    pos.push(a);
  }
  return { pos, opts, flags };
}

export function optVals(p: Parsed, names: readonly string[]): string[] {
  return p.opts.filter(([k]) => names.includes(k)).map(([, v]) => v);
}

export function has(p: Parsed, names: readonly string[]): boolean {
  return names.some((n) => p.flags.has(n)) || p.opts.some(([k]) => names.includes(k));
}

/** Skips leading options (and the values of `valueOpts`). Returns the first non-option index. */
export function skipOptions(
  args: readonly string[],
  valueOpts: readonly string[] = [],
): { idx: number; taken: string[] } {
  const taken: string[] = [];
  let i = 0;
  while (i < args.length) {
    const a = args[i] as string;
    if (a === "--") {
      i++;
      break;
    }
    if (!a.startsWith("-") || a === "-") break;
    taken.push(a);
    if (!a.includes("=") && valueOpts.includes(a)) {
      const v = args[i + 1];
      if (v !== undefined) taken.push(v);
      i += 2;
      continue;
    }
    i++;
  }
  return { idx: i, taken };
}

export const ASSIGN = /^([A-Za-z_][A-Za-z0-9_]*)\+?=/;
