import type { CapabilityId, Severity } from "../capabilities";
import type { Seg } from "./command";
import type { Ctx } from "./context";

/** What a `$(…)` / backtick substitution did. */
export interface SubInfo {
  text: string;
  /** It read a secret (its own findings include secrets_read). */
  secrets: boolean;
  /** Its output is data worth smuggling: file contents, encodings, env dumps. */
  exfil: boolean;
}

/** State that earlier commands in the same script leave behind. */
export interface Session {
  env: Record<string, string>;
  /** Accumulated `cd` target: undefined = never moved, null = unknown. */
  cd: string | null | undefined;
  /** Files loaded with `source` / `.`. */
  envFiles: string[];
  kube: string[];
  tf: string[];
  pulumi: string[];
  railway: string[];
  gcloud: string[];
}

export interface RuleCtx {
  ctx: Ctx;
  cwd?: string;
  home?: string;
  session: Session;
  /** Context from enclosing wrappers (`ssh prod-db "…"`, `railway run -e production …`). */
  hints: readonly string[];
  emit(
    capability: CapabilityId,
    severity: Severity,
    rule: string,
    summary: string,
    evidence?: string,
  ): void;
  /** The first value that points at production, after resolving variables set earlier. */
  prod(values: readonly (string | undefined)[]): string | undefined;
  /** What a tool that reads env/config implicitly would see: inline env, wrapper hints, and
   * (with `withSession`) earlier exports, sourced env files and the `cd` path. */
  implicit(seg: Seg, withSession: boolean): string[];
  /** Expands `$VAR` references set earlier in the script. */
  resolve(text: string): string;
  /** The substitution behind placeholder `id`. */
  sub(id: number): SubInfo | undefined;
}

export type ShellRule = (seg: Seg, rc: RuleCtx) => void;
