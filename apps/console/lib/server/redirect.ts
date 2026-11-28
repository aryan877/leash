import { redirect } from "next/navigation";
import { getSession, homeFor } from "./session";

/** "/" and the v1 top-level routes (/approvals, …) land in the user's current organisation. */
export async function redirectIntoOrg(path = "/live"): Promise<never> {
  const session = await getSession();
  if (!session) redirect(`/sign-in${path === "/live" ? "" : `?next=${encodeURIComponent(path)}`}`);
  const home = await homeFor(session);
  if (home === "/onboarding") redirect(home);
  redirect(home.replace(/\/live$/, path));
}
