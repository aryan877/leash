/** Inlined at build time; next.config.ts falls back to the root .env.local. */
export const GATEWAY_URL = (
  process.env.NEXT_PUBLIC_LEASH_GATEWAY_URL || "http://127.0.0.1:8788"
).replace(/\/+$/, "");

/**
 * NEXT_PUBLIC_LEASH_DIRECT=1: v1 fallback where the browser calls a single-tenant gateway itself,
 * with NEXT_PUBLIC_LEASH_TOKEN. Off by default: the console's BFF proxies with the session's role.
 */
export const DIRECT = process.env.NEXT_PUBLIC_LEASH_DIRECT === "1";

/** Only used in DIRECT mode. */
export const TOKEN = (DIRECT && process.env.NEXT_PUBLIC_LEASH_TOKEN) || undefined;

/** Must match the gateway's LEASH_APPROVAL_TIMEOUT_SECONDS; drives the approval countdowns. */
export const APPROVAL_TIMEOUT_MS =
  (Number(process.env.NEXT_PUBLIC_LEASH_APPROVAL_TIMEOUT_SECONDS) || 120) * 1000;
