import { ASSIGN } from "./args";
import { buildSeg, literalOutput, type Seg } from "./command";
import { type Ctx, Findings, hasMarker } from "./context";
import { dbRules } from "./db";
import { fileRules } from "./files";
import { gitAcross, gitRules } from "./git";
import { infraRules } from "./infra";
import { networkRules } from "./network";
import { publishRules } from "./publish";
import type { RuleCtx, Session, ShellRule, SubInfo } from "./rule";
import { SUB_PREFIX, scanScript } from "./scan";
import { secretRules } from "./secrets";
import { selfRules } from "./self";

const MAX_DEPTH = 8;

const RULES: ShellRule[] = [
  ...dbRules,
  ...infraRules,
  ...gitRules,
  ...fileRules,
  ...secretRules,
  ...networkRules,
  ...publishRules,
  ...selfRules,
];

/** Output worth smuggling out: file contents, encodings, environment and identity. */
const EXFIL =
  /\b(cat|head|tail|tac|less|base64|xxd|od|hexdump|gzip|bzip2|xz|zstd|openssl|tar|zip|env|printenv|whoami|hostname|id|uname|ifconfig|history|security|gh)\b/;

export interface Scope {
  ctx: Ctx;
  cwd?: string;
  home?: string;
  env: Record<string, string>;
  hints: string[];
  cd: string | null | undefined;
  depth: number;
  /** Set once nesting hit MAX_DEPTH and the rest was flattened into one pass. */
  flat?: boolean;
  /** Substitutions across the whole command, indexed by placeholder id. */
  subs: SubInfo[];
}

export function newScope(ctx: Ctx, cwd: string | undefined, home: string | undefined): Scope {
  return { ctx, cwd, home, env: {}, hints: [], cd: undefined, depth: 0, subs: [] };
}

const resolveVars = (text: string, env: Record<string, string>): string => {
  let out = text;
  for (let pass = 0; pass < 2; pass++)
    out = out.replace(/\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?/g, (m, name: string) => env[name] ?? m);
  return out;
};

function nextCd(cur: string | null | undefined, arg: string | undefined): string | null {
  if (arg === undefined || arg === "~") return "~";
  if (arg === "-" || arg.includes(SUB_PREFIX)) return null;
  if (arg.startsWith("$")) {
    if (/^\$\{?HOME\}?/.test(arg)) return arg.replace(/^\$\{?HOME\}?/, "~");
    if (/^\$\{?(TMPDIR|TMP|TEMP)\}?/.test(arg)) return "/tmp";
    return null;
  }
  if (arg.startsWith("/") || arg.startsWith("~")) return arg;
  if (cur === null) return null;
  return cur ? `${cur}/${arg}` : arg;
}

/** Remembers what a command changes for the ones after it. */
function track(seg: Seg, s: Session): void {
  const a = seg.args;
  switch (seg.prog) {
    case "":
      Object.assign(s.env, seg.env);
      return;
    case "export":
    case "declare":
    case "typeset":
    case "local":
    case "readonly":
      for (const w of a) {
        const m = ASSIGN.exec(w);
        if (m) s.env[m[1] as string] = w.slice(m[0].length);
      }
      return;
    case "cd":
    case "pushd":
      s.cd = nextCd(
        s.cd,
        a.find((x) => !x.startsWith("-") || x === "-"),
      );
      return;
    case "popd":
      s.cd = null;
      return;
    case "source":
    case ".":
      s.envFiles.push(...a);
      return;
    case "kubectl":
      if (a[0] === "config" && (a[1] === "use-context" || a[1] === "set-context"))
        s.kube.push(...a.slice(2));
      return;
    case "kubectx":
    case "kubens":
      s.kube.push(...a);
      return;
    case "terraform":
    case "tofu":
      if (a[0] === "workspace" && (a[1] === "select" || a[1] === "new")) s.tf.push(...a.slice(2));
      return;
    case "pulumi":
      if (a[0] === "stack" && a[1] === "select") s.pulumi.push(...a.slice(2));
      return;
    case "railway":
      if (a[0] === "environment" || a[0] === "link") s.railway.push(...a.slice(1));
      return;
    case "gcloud":
      if (a[0] === "config" && a[1] === "set") s.gcloud.push(...a.slice(2));
      return;
    default:
      return;
  }
}

/** Classifies a shell script, adding findings to `out`. Returns its top-level commands. */
export function analyzeScript(script: string, scope: Scope, out: Findings): Seg[] {
  if (!script.trim()) return [];
  if (scope.flat && scope.depth > MAX_DEPTH + 1) return [];
  if (scope.depth > MAX_DEPTH && !scope.flat) {
    // Too deep to be real: flatten quotes, substitutions and nested shells into plain
    // commands and classify once, so wrapping a command in more layers can't hide it.
    const flat = script
      .replace(/\$\(/g, " ")
      .replace(/[`"'\\()]/g, " ")
      .replace(/(^|\s)(bash|sh|zsh|dash|ksh|fish|eval|-[a-z]*c)(?=\s|$)/g, "\n");
    return analyzeScript(flat, { ...scope, flat: true }, out);
  }
  const firstId = scope.subs.length;
  const { segments, subs } = scanScript(script, firstId);
  for (const text of subs) scope.subs.push({ text, secrets: false, exfil: EXFIL.test(text) });
  subs.forEach((text, k) => {
    const child = new Findings();
    analyzeScript(text, { ...scope, depth: scope.depth + 1 }, child);
    for (const f of child.list()) out.add(f);
    const info = scope.subs[firstId + k];
    if (info && child.has("secrets_read")) {
      info.secrets = true;
      info.exfil = true;
    }
  });

  const session: Session = {
    env: { ...scope.env },
    cd: scope.cd,
    envFiles: [],
    kube: [],
    tf: [],
    pulumi: [],
    railway: [],
    gcloud: [],
  };
  const segs = segments.map(buildSeg);
  const rcs = new Map<Seg, RuleCtx>();
  segs.forEach((seg, i) => {
    if (seg.op === "|" && i > 0) seg.pipeFrom = segs[i - 1];
  });

  for (const seg of segs) {
    if (seg.stdin === undefined && seg.pipeFrom) seg.stdin = literalOutput(seg.pipeFrom);
    const rc: RuleCtx = {
      ctx: scope.ctx,
      cwd: scope.cwd,
      home: scope.home,
      session,
      hints: scope.hints,
      emit: (capability, severity, rule, summary, evidence) => {
        out.emit(capability, severity, rule, summary, evidence ?? seg.raw);
        seg.found.add(capability);
      },
      prod: (values) => {
        for (const v of values) {
          if (!v) continue;
          if (hasMarker(v, scope.ctx.markers)) return v;
          if (v.includes("$") && hasMarker(resolveVars(v, session.env), scope.ctx.markers))
            return v;
        }
        return undefined;
      },
      implicit: (s, withSession) => {
        const vals = [
          ...Object.entries(s.env).map(([k, v]) => `${k}=${v}`),
          ...s.hints,
          ...scope.hints,
        ];
        if (withSession) {
          vals.push(
            ...Object.entries(session.env).map(([k, v]) => `${k}=${v}`),
            ...session.envFiles,
          );
          if (session.cd) vals.push(session.cd);
        }
        return vals;
      },
      resolve: (text) => resolveVars(text, session.env),
      sub: (id) => scope.subs[id],
    };
    rcs.set(seg, rc);

    const nested = [...seg.nested];
    if (seg.shellStdin && seg.stdin) nested.push({ script: seg.stdin, hints: [] });
    for (const n of nested) {
      const child = new Findings();
      const inner = analyzeScript(
        n.script,
        {
          ...scope,
          env: { ...session.env, ...seg.env },
          hints: [...scope.hints, ...seg.hints, ...n.hints],
          cd: session.cd,
          depth: scope.depth + 1,
        },
        child,
      );
      for (const f of child.list()) {
        out.add(f);
        seg.found.add(f.capability);
      }
      if (inner.some((s) => s.carriesSecret)) seg.carriesSecret = true;
    }

    for (const rule of RULES) rule(seg, rc);

    seg.carriesSecret ||=
      seg.found.has("secrets_read") ||
      seg.subIds.some((id) => scope.subs[id]?.secrets === true) ||
      (seg.pipeFrom?.carriesSecret ?? false);
    track(seg, session);
  }
  gitAcross(segs, (seg) => rcs.get(seg));
  return segs;
}
