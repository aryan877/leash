import { db, schema } from "@leash/database";
import { and, desc, eq, like } from "drizzle-orm";
import { orgRoute } from "@/lib/server/route";

export const dynamic = "force-dynamic";

/**
 * Human actions the console recorded itself (legacy single-tenant gateway): who answered which
 * approval, revoked which grant, flipped the kill switch or shipped an experiment.
 */
export async function GET(req: Request, ctx: { params: Promise<{ org: string }> }) {
  const r = await orgRoute(req, (await ctx.params).org, "view");
  if (r.error) return r.error;
  const rows = await db
    .select({
      at: schema.event.at,
      type: schema.event.type,
      json: schema.event.json,
      userId: schema.event.actorUserId,
    })
    .from(schema.event)
    .where(and(eq(schema.event.organizationId, r.organization.id), like(schema.event.id, "con_%")))
    .orderBy(desc(schema.event.at))
    .limit(500);
  return Response.json({
    actions: rows.map((row) => {
      const json = row.json as unknown as Record<string, { id?: string; on?: boolean } | undefined>;
      const target = json.approval?.id ?? json.grant?.id;
      return {
        at: row.at.toISOString(),
        type: row.type,
        userId: row.userId,
        targetId: target ?? null,
        on: json.kill?.on ?? null,
      };
    }),
  });
}
