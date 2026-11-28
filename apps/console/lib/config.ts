/** Must match the gateway's LEASH_APPROVAL_TIMEOUT_SECONDS; drives the approval countdowns. */
export const APPROVAL_TIMEOUT_MS =
  (Number(process.env.NEXT_PUBLIC_LEASH_APPROVAL_TIMEOUT_SECONDS) || 120) * 1000;
