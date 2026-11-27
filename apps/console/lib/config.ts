/** Inlined at build time; next.config.ts falls back to the root .env.local. */
export const GATEWAY_URL = (
  process.env.NEXT_PUBLIC_LEASH_GATEWAY_URL || "http://127.0.0.1:8788"
).replace(/\/+$/, "");

/** Bearer token for writes (approvals, grants, kill switch). */
export const TOKEN = process.env.NEXT_PUBLIC_LEASH_TOKEN || undefined;

/** Must match the gateway's LEASH_APPROVAL_TIMEOUT_SECONDS; drives the approval countdowns. */
export const APPROVAL_TIMEOUT_MS =
  (Number(process.env.NEXT_PUBLIC_LEASH_APPROVAL_TIMEOUT_SECONDS) || 120) * 1000;

/** Recorded as `by` on approvals; the gateway picks a default when unset. */
export const OPERATOR = process.env.NEXT_PUBLIC_LEASH_OPERATOR || undefined;
