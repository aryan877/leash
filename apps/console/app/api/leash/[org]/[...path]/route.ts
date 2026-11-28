import { auth, can, membershipBySlug } from "@leash/auth";
import { actionFor, forbidden, gatewayUrl, upstreamHeaders } from "@/lib/server/gateway";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ org: string; path: string[] }> };

/**
 * BFF: the browser never holds a gateway credential. Checks the Better Auth session and the
 * member's role, then forwards to the gateway (SSE included) per docs/PLATFORM.md.
 */
async function handle(req: Request, ctx: Context) {
  const { org, path } = await ctx.params;
  const session = await auth.api.getSession({ headers: req.headers });
  if (!session) return Response.json({ error: "Sign in first." }, { status: 401 });
  const membership = await membershipBySlug(session.user.id, org);
  if (!membership) {
    return Response.json({ error: "Not a member of this organisation." }, { status: 404 });
  }

  const sub = `/${path.map(encodeURIComponent).join("/")}`;
  if (!sub.startsWith("/v1/") && sub !== "/health") {
    return Response.json({ error: "Unknown gateway route." }, { status: 404 });
  }
  const action = actionFor(req.method, sub);
  if (!can(membership.role, action)) return forbidden(membership.role, action);

  const headers = upstreamHeaders(req, {
    organizationId: membership.organization.id,
    userId: session.user.id,
    role: membership.role,
  });
  const body = req.method === "GET" || req.method === "HEAD" ? undefined : await req.text();

  let upstream: Response;
  try {
    upstream = await fetch(`${gatewayUrl()}${sub}${new URL(req.url).search}`, {
      method: req.method,
      headers,
      body,
      signal: req.signal,
      cache: "no-store",
    });
  } catch {
    return Response.json(
      { error: `Can't reach the Leash gateway at ${gatewayUrl()}.` },
      { status: 502 },
    );
  }

  const out = new Headers();
  for (const name of ["content-type", "cache-control"]) {
    const value = upstream.headers.get(name);
    if (value) out.set(name, value);
  }
  if (out.get("content-type")?.includes("text/event-stream")) {
    out.set("cache-control", "no-cache, no-transform");
    out.set("x-accel-buffering", "no");
  }
  return new Response(upstream.body, { status: upstream.status, headers: out });
}

export { handle as GET, handle as POST };
