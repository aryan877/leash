import { db, schema } from "@leash/database";
import { and, eq, isNull } from "drizzle-orm";
import { orgRoute } from "@/lib/server/route";

export const dynamic = "force-dynamic";

/** Revoke: the gateway refuses the token on its next call. */
export async function DELETE(req: Request, ctx: { params: Promise<{ org: string; id: string }> }) {
  const { org, id } = await ctx.params;
  const r = await orgRoute(req, org, "tokens");
  if (r.error) return r.error;
  const [row] = await db
    .update(schema.agentToken)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(schema.agentToken.id, id),
        eq(schema.agentToken.organizationId, r.organization.id),
        isNull(schema.agentToken.revokedAt),
      ),
    )
    .returning({ id: schema.agentToken.id });
  return row
    ? Response.json({ ok: true })
    : Response.json({ error: "No such active token." }, { status: 404 });
}
