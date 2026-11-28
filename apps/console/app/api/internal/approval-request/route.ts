import { appUrl, can } from "@leash/auth";
import { type Approval, capabilities } from "@leash/core";
import { db, schema } from "@leash/database";
import { sendApprovalRequestEmail } from "@leash/email";
import { eq } from "drizzle-orm";

export const dynamic = "force-dynamic";

/**
 * Gateway → console: "approval created, tell the people who can answer it".
 * POST with `Authorization: Bearer ${LEASH_INTERNAL_TOKEN}` and `{ organizationId, approval }`.
 */
export async function POST(req: Request) {
  const token = process.env.LEASH_INTERNAL_TOKEN;
  if (!token || req.headers.get("authorization") !== `Bearer ${token}`) {
    return Response.json({ error: "Internal endpoint." }, { status: 401 });
  }
  const { organizationId, approval } = (await req.json()) as {
    organizationId: string;
    approval: Approval;
  };
  const [org] = await db
    .select()
    .from(schema.organization)
    .where(eq(schema.organization.id, organizationId));
  if (!org) return Response.json({ error: "Unknown organisation." }, { status: 404 });
  const people = await db
    .select({ email: schema.user.email, role: schema.member.role })
    .from(schema.member)
    .innerJoin(schema.user, eq(schema.member.userId, schema.user.id))
    .where(eq(schema.member.organizationId, organizationId));
  const to = people.filter((p) => can(p.role, "approve")).map((p) => p.email);
  if (to.length === 0) return Response.json({ sent: 0 });
  const caps = [...new Set(approval.findings.map((f) => f.capability))];
  const labels = caps.map((c) => (capabilities[c]?.label ?? c).toLowerCase());
  await sendApprovalRequestEmail(to, {
    appUrl: appUrl(),
    organizationName: org.name,
    agentId: approval.agent.id,
    wants:
      labels.length > 1
        ? `${labels.slice(0, -1).join(", ")} and ${labels.at(-1)}`
        : (labels[0] ?? "use a risky power"),
    consequences: [...new Set(approval.findings.map((f) => f.summary))],
    command:
      approval.action.command ??
      approval.action.path ??
      approval.action.url ??
      approval.action.toolName,
    evidence: approval.findings.map((f) => f.evidence),
    reviewUrl: `${appUrl()}/${org.slug}/approvals?approval=${encodeURIComponent(approval.id)}`,
    timeoutMinutes: Math.round(Number(process.env.LEASH_APPROVAL_TIMEOUT_SECONDS ?? 120) / 60) || 2,
  });
  return Response.json({ sent: to.length });
}
