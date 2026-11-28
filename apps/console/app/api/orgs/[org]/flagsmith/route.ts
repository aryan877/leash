import { db, encryptSecret, schema } from "@leash/database";
import { eq } from "drizzle-orm";
import { bundledFlagsmith, type FlagsmithProbe, probeFlagsmith } from "@/lib/server/flagsmith";
import { orgRoute } from "@/lib/server/route";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ org: string }> };

export async function GET(req: Request, ctx: Context) {
  const r = await orgRoute(req, (await ctx.params).org, "view");
  if (r.error) return r.error;
  const [row] = await db
    .select()
    .from(schema.flagsmithConnection)
    .where(eq(schema.flagsmithConnection.organizationId, r.organization.id));
  return Response.json({
    connection: row
      ? {
          status: row.status,
          apiUrl: row.apiUrl,
          projectId: row.projectId,
          environmentKey: row.environmentKey,
          checklist: row.checklist,
          error: row.error,
          connectedAt: row.connectedAt,
        }
      : null,
    bundled: bundledFlagsmith() ? { apiUrl: bundledFlagsmith()?.apiUrl } : null,
  });
}

/** Connect (or re-check) Flagsmith. Streams NDJSON: one checklist step per line, then the result. */
export async function POST(req: Request, ctx: Context) {
  const r = await orgRoute(req, (await ctx.params).org, "flagsmith");
  if (r.error) return r.error;
  const body = (await req.json().catch(() => ({}))) as {
    mode?: "bundled" | "custom";
    apiUrl?: string;
    adminKey?: string;
  };
  const target =
    body.mode === "bundled"
      ? bundledFlagsmith()
      : body.apiUrl && body.adminKey
        ? { apiUrl: body.apiUrl.trim(), adminKey: body.adminKey.trim() }
        : null;
  if (!target) {
    return Response.json(
      {
        error:
          body.mode === "bundled"
            ? "No bundled Flagsmith here."
            : "Enter the API URL and an organisation API key.",
      },
      { status: 400 },
    );
  }
  const orgId = r.organization.id;
  const userId = r.session.user.id;
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const line = (v: unknown) => controller.enqueue(encoder.encode(`${JSON.stringify(v)}\n`));
      const probe = probeFlagsmith(target.apiUrl, target.adminKey);
      let result: FlagsmithProbe | undefined;
      for (;;) {
        const next = await probe.next();
        if (next.done) {
          result = next.value;
          break;
        }
        line({ type: "step", item: next.value });
      }
      const env = process.env;
      const bundled = body.mode === "bundled";
      const values = {
        apiUrl: target.apiUrl,
        adminKey: encryptSecret(target.adminKey),
        projectId: result.projectId,
        environmentKey: result.environmentKey,
        serverKey: result.serverKey ?? (bundled ? (env.FLAGSMITH_SERVER_KEY ?? null) : null),
        healthWebhookUrl:
          result.healthWebhookUrl ?? (bundled ? (env.FLAGSMITH_HEALTH_WEBHOOK_URL ?? null) : null),
        webhookSecret: bundled ? (env.LEASH_WEBHOOK_SECRET ?? null) : null,
        status: result.ok
          ? ("connected" as const)
          : result.error
            ? ("error" as const)
            : ("pending" as const),
        checklist: result.checklist,
        error: result.error,
        connectedBy: userId,
        connectedAt: result.ok ? new Date() : null,
      };
      await db
        .insert(schema.flagsmithConnection)
        .values({ organizationId: orgId, ...values })
        .onConflictDoUpdate({ target: schema.flagsmithConnection.organizationId, set: values });
      line({ type: "done", status: values.status, error: result.error });
      controller.close();
    },
  });
  return new Response(stream, {
    headers: { "content-type": "application/x-ndjson", "cache-control": "no-cache, no-transform" },
  });
}
