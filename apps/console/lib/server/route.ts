import { type Action, auth, can, membershipBySlug, whyNot } from "@leash/auth";

/** Session + membership + role check for an org API route. Returns a Response on failure. */
export async function orgRoute(req: Request, slug: string, action: Action) {
  const session = await auth.api.getSession({ headers: req.headers });
  if (!session) return { error: Response.json({ error: "Sign in first." }, { status: 401 }) };
  const m = await membershipBySlug(session.user.id, slug);
  if (!m)
    return {
      error: Response.json({ error: "Not a member of this organisation." }, { status: 404 }),
    };
  if (!can(m.role, action)) {
    return { error: Response.json({ error: whyNot(m.role, action) }, { status: 403 }) };
  }
  return { session, organization: m.organization, role: m.role };
}
