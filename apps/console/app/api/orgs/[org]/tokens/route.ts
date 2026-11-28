import { db, newAgentToken, newId, schema } from "@leash/database";
import { desc, eq } from "drizzle-orm";
import { orgRoute } from "@/lib/server/route";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ org: string }> };

export async function GET(req: Request, ctx: Context) {
  const r = await orgRoute(req, (await ctx.params).org, "view");
  if (r.error) return r.error;
  const tokens = await db
    .select({
      id: schema.agentToken.id,
      name: schema.agentToken.name,
      prefix: schema.agentToken.prefix,
      createdAt: schema.agentToken.createdAt,
      lastUsedAt: schema.agentToken.lastUsedAt,
      revokedAt: schema.agentToken.revokedAt,
      createdBy: schema.user.name,
    })
    .from(schema.agentToken)
    .leftJoin(schema.user, eq(schema.agentToken.createdBy, schema.user.id))
    .where(eq(schema.agentToken.organizationId, r.organization.id))
    .orderBy(desc(schema.agentToken.createdAt));
  return Response.json({ tokens });
}

/** Creates a token. The plaintext is in this response and nowhere else, ever. */
export async function POST(req: Request, ctx: Context) {
  const r = await orgRoute(req, (await ctx.params).org, "tokens");
  if (r.error) return r.error;
  const { name } = (await req.json().catch(() => ({}))) as { name?: string };
  const label = name?.trim().slice(0, 80);
  if (!label) return Response.json({ error: "Give the token a name." }, { status: 400 });
  const t = newAgentToken();
  const id = newId("tok");
  await db.insert(schema.agentToken).values({
    id,
    organizationId: r.organization.id,
    name: label,
    prefix: t.prefix,
    tokenHash: t.hash,
    createdBy: r.session.user.id,
  });
  return Response.json({ id, name: label, prefix: t.prefix, token: t.token }, { status: 201 });
}
