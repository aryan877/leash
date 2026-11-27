import type { ActionInput, Finding } from "./types";

export interface ClassifyContext {
  /** Hostnames, env var names or URL fragments that mean "production", e.g. "PROD_DATABASE_URL". */
  prodMarkers: string[];
  /** Domains agents may send data to. */
  egressAllowlist: string[];
  /** Branch names treated as protected. */
  protectedBranches: string[];
}

export const defaultContext: ClassifyContext = {
  prodMarkers: ["PROD", "PRODUCTION", "prod.", "-prod", "_prod"],
  egressAllowlist: ["github.com", "api.github.com", "registry.npmjs.org", "localhost", "127.0.0.1"],
  protectedBranches: ["main", "master", "production", "release"],
};

/**
 * Pure and deterministic: turns one agent action into the risky capabilities it would use.
 * Returns [] for ordinary work. Implemented in rules/ (see docs/ARCHITECTURE.md).
 */
export function classify(_action: ActionInput, _context: ClassifyContext = defaultContext): Finding[] {
  return [];
}
