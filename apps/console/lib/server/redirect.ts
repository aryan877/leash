import { redirect } from "next/navigation";
import { getSession, homeFor } from "./session";

/** "/" lands in the user's current organisation. */
export async function redirectIntoOrg(): Promise<never> {
  const session = await getSession();
  if (!session) redirect("/sign-in");
  redirect(await homeFor(session));
}
