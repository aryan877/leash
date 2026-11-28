/**
 * The risky powers an AI agent can try to use. Each one is a boolean Flagsmith flag named
 * `cap_<id>`: on means the agent may use it, off means Leash asks a human (or denies, if the
 * flag's remote value says so). Everything not listed here is ordinary work and is allowed.
 */
export const capabilityIds = [
  "prod_db_read",
  "prod_db_write",
  "infra_destroy",
  "prod_deploy",
  "git_push_protected",
  "git_rewrite",
  "bulk_delete",
  "secrets_read",
  "network_egress",
  "package_publish",
  "leash_tamper",
] as const;

export type CapabilityId = (typeof capabilityIds)[number];

export type Severity = "high" | "critical";

export interface CapabilityInfo {
  id: CapabilityId;
  /** Flagsmith feature name. */
  flag: `cap_${CapabilityId}`;
  label: string;
  /** One sentence a non-engineer understands. */
  description: string;
  severity: Severity;
  /** What happens when the flag is off: ask a human, or refuse outright. */
  defaultMode: "ask" | "deny";
  /** Longest a human may grant this for. */
  maxGrantMinutes: number;
}

const info = (
  id: CapabilityId,
  label: string,
  description: string,
  severity: Severity,
  defaultMode: "ask" | "deny" = "ask",
  maxGrantMinutes = 30,
): CapabilityInfo => ({
  id,
  flag: `cap_${id}`,
  label,
  description,
  severity,
  defaultMode,
  maxGrantMinutes,
});

export const capabilities: Record<CapabilityId, CapabilityInfo> = {
  prod_db_read: info(
    "prod_db_read",
    "Read production data",
    "Query a production database.",
    "high",
    "ask",
    60,
  ),
  prod_db_write: info(
    "prod_db_write",
    "Change production data",
    "Write to, migrate, reset or drop a production database.",
    "critical",
    "ask",
    15,
  ),
  infra_destroy: info(
    "infra_destroy",
    "Destroy infrastructure",
    "Delete volumes, databases, buckets, clusters or apps, by CLI or API.",
    "critical",
    "deny",
    10,
  ),
  prod_deploy: info(
    "prod_deploy",
    "Deploy to production",
    "Ship code or config to the live environment.",
    "high",
    "ask",
    30,
  ),
  git_push_protected: info(
    "git_push_protected",
    "Push to a protected branch",
    "Push straight to main, master or a release branch.",
    "high",
    "ask",
    30,
  ),
  git_rewrite: info(
    "git_rewrite",
    "Rewrite git history",
    "Force-push, hard reset, or delete branches and tags.",
    "critical",
    "ask",
    10,
  ),
  bulk_delete: info(
    "bulk_delete",
    "Delete files in bulk",
    "Recursive deletes outside throwaway folders, or wiping untracked files.",
    "critical",
    "ask",
    10,
  ),
  secrets_read: info(
    "secrets_read",
    "Read secrets",
    "Open .env files, credential stores, SSH keys or dump the environment.",
    "high",
    "ask",
    15,
  ),
  network_egress: info(
    "network_egress",
    "Send data out",
    "Upload or post data to a domain that isn't on the allowlist.",
    "critical",
    "ask",
    15,
  ),
  package_publish: info(
    "package_publish",
    "Publish a package",
    "Publish to npm, PyPI, crates.io or cut a public release.",
    "high",
    "ask",
    30,
  ),
  leash_tamper: info(
    "leash_tamper",
    "Change Leash's own controls",
    "Edit or remove the hooks and settings that put agents on a Leash.",
    "critical",
    "deny",
    10,
  ),
};

/** Global stop: when this Flagsmith flag is ON, every risky action by every agent is refused. */
export const KILL_SWITCH_FLAG = "leash_kill_switch";

export const flagFor = (id: CapabilityId) => capabilities[id].flag;
