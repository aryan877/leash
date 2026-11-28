import { zValidator } from "@hono/zod-validator";
import {
  ActivityRequestSchema,
  AgentRefSchema,
  ApprovalAnswerSchema,
  ApprovalStatusSchema,
  CapabilityIdSchema,
  DecideRequestSchema,
  type LeashEvent,
  SessionStatusSchema,
} from "@leash/core";
import { parseFlagsmithWebhook, verifyFlagsmithSignature } from "@leash/flagsmith";
import type { Server } from "bun";
import { type Context, Hono, type MiddlewareHandler } from "hono";
import { cors } from "hono/cors";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import { LeashError, type LeashService } from "./service";
import { actorOf, type Caller, type Permission, permits, type Tenancy } from "./tenancy";

export interface AppOptions {
  consoleOrigins: string[];
  heartbeatMs?: number;
}

type Env = {
  Bindings: { server?: Server<unknown> };
  Variables: { caller: Caller; service: LeashService };
};

const KillRequestSchema = z.object({ on: z.boolean(), reason: z.string().max(500).optional() });
const CompleteRequestSchema = z.object({ agent: AgentRefSchema.optional() });
const StopRequestSchema = z.object({ on: z.boolean(), reason: z.string().max(500).optional() });
const GrantRequestSchema = z.object({
  agentId: z.string().min(1),
  capability: CapabilityIdSchema,
  minutes: z.number().int().positive().max(240),
});
const PolicyRequestSchema = z
  .object({
    mode: z.enum(["ask", "deny"]).optional(),
    maxGrantMinutes: z.number().int().positive().max(240).optional(),
    enabledByDefault: z.boolean().optional(),
  })
  .refine(
    (body) => Object.keys(body).length > 0,
    "Send mode, maxGrantMinutes or enabledByDefault.",
  );
const ConnectRequestSchema = z.union([
  z.object({ bundled: z.literal(true) }),
  z.object({
    apiUrl: z.url(),
    adminKey: z.string().min(8),
    organisationId: z.number().int().positive().optional(),
  }),
]);
const ListQuery = z.object({ limit: z.coerce.number().int().positive().max(1000).optional() });
const flag = z
  .enum(["1", "0", "true", "false"])
  .transform((value) => value === "1" || value === "true")
  .optional();

/** 400 with the zod issues, instead of the validator's default body. */
const validationHook = (result: { success: boolean; error?: { issues: unknown } }, c: Context) => {
  if (!result.success) {
    return c.json({ error: "Invalid request", issues: result.error?.issues }, 400);
  }
};

/** Long requests (held decisions, SSE) must not hit Bun's idle timeout. */
const noIdleTimeout = (c: Context<Env>) => c.env?.server?.timeout(c.req.raw, 0);

const denied: Record<Permission, string> = {
  view: "You're not allowed to see this organisation.",
  decide: "Only agents (an lsh_ token) can ask for decisions.",
  complete: "Only agents (an lsh_ token) can complete sessions.",
  killOn: "Only owners, admins, approvers and agents can turn the kill switch on.",
  approve: "Only owners, admins and approvers can answer requests.",
  grant: "Only owners, admins and approvers can grant or revoke access.",
  kill: "Only owners, admins and approvers can turn the kill switch off.",
  policy: "Only owners and admins can change policies.",
  members: "Only owners and admins can manage members.",
  tokens: "Only owners and admins can manage agent tokens.",
  flagsmith: "Only owners and admins can change the Flagsmith connection.",
  orgSettings: "Only owners and admins can change organisation settings.",
  deleteOrg: "Only the owner can delete the organisation.",
};

async function readJson(c: Context): Promise<unknown> {
  const text = await c.req.text();
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new LeashError(400, "Body is not JSON.");
  }
}

export function createApp(tenancy: Tenancy, options: AppOptions) {
  /** Authenticates, checks the role matrix, and binds the caller's organisation service. */
  const need =
    (permission: Permission): MiddlewareHandler<Env> =>
    async (c, next) => {
      const result = await tenancy.authenticate({
        header: (name) => c.req.header(name),
        query: (name) => c.req.query(name),
      });
      if (result === null) {
        return c.json(
          { error: "Send Authorization: Bearer <agent token> (or the console's internal token)." },
          401,
        );
      }
      if ("status" in result) return c.json({ error: result.error }, result.status);
      if (!permits(result, permission)) {
        // No credentials at all: say what to send, rather than "forbidden".
        if (result.kind === "anonymous") {
          return c.json({ error: "Send Authorization: Bearer <agent token or LEASH_TOKEN>." }, 401);
        }
        return c.json({ error: denied[permission] }, 403);
      }
      c.set("caller", result);
      c.set("service", await tenancy.service(result.orgId));
      await next();
    };

  const app = new Hono<Env>();

  app.use(
    "*",
    cors({
      origin: options.consoleOrigins,
      allowMethods: ["GET", "POST", "OPTIONS"],
      allowHeaders: [
        "Authorization",
        "Content-Type",
        "Last-Event-ID",
        "x-leash-org-id",
        "x-leash-user-id",
        "x-leash-role",
      ],
      maxAge: 600,
    }),
  );

  app.onError((error, c) => {
    if (error instanceof LeashError) return c.json({ error: error.message }, error.status);
    console.error("[leash] unexpected error", error);
    return c.json({ error: "Leash hit an unexpected error." }, 500);
  });

  app.get("/health", async (c) => {
    const result = await tenancy
      .authenticate({ header: (name) => c.req.header(name), query: (name) => c.req.query(name) })
      .catch(() => null);
    const orgId = result && !("status" in result) ? result.orgId : undefined;
    return c.json({ ...(await tenancy.health(orgId)), multiTenant: tenancy.multiTenant });
  });

  // The installer and `leash doctor` check a token with this before writing any hook.
  app.get("/v1/whoami", async (c) => {
    const caller = await tenancy.authenticate({
      header: (name) => c.req.header(name),
      query: (name) => c.req.query(name),
    });
    const me =
      caller && !("status" in caller) && caller.kind === "agent"
        ? await tenancy.whoami?.(caller.orgId, caller.tokenId)
        : undefined;
    if (!me) {
      const error =
        caller && "status" in caller && caller.status === 401
          ? caller.error
          : "Send Authorization: Bearer lsh_… (an agent token that hasn't been revoked).";
      return c.json({ error }, 401);
    }
    return c.json(me);
  });

  // Flagsmith calls these on every flag change. It can't send a bearer token, so the HMAC
  // signature (X-Flagsmith-Signature) with the organisation's webhook secret is the credential.
  const webhook = async (c: Context<Env>, orgId: string | undefined) => {
    const target = await tenancy.webhook(orgId);
    if (!target) return c.json({ error: "No webhook secret for this organisation." }, 404);
    const body = await c.req.text();
    if (!verifyFlagsmithSignature(body, c.req.header("x-flagsmith-signature"), target.secret)) {
      return c.json({ error: "Bad X-Flagsmith-Signature." }, 401);
    }
    let payload: unknown;
    try {
      payload = JSON.parse(body);
    } catch {
      return c.json({ error: "Body is not JSON." }, 400);
    }
    const change = parseFlagsmithWebhook(payload);
    if (!change) return c.json({ ok: true, ignored: true });
    await (await tenancy.service(target.orgId)).onFlagsmithChange(change);
    return c.json({ ok: true });
  };
  app.post("/v1/flagsmith/webhook/:orgId", (c) => webhook(c, c.req.param("orgId")));
  app.post("/v1/flagsmith/webhook", (c) => webhook(c, undefined));

  app.post(
    "/v1/decide",
    need("decide"),
    zValidator("json", DecideRequestSchema, validationHook),
    async (c) => {
      const request = c.req.valid("json");
      const caller = c.get("caller");
      if (request.wait) noIdleTimeout(c);
      return c.json(
        await c
          .get("service")
          .decide(request, caller.kind === "agent" ? { tokenId: caller.tokenId } : {}),
      );
    },
  );

  app.get(
    "/v1/approvals",
    need("view"),
    zValidator(
      "query",
      ListQuery.extend({ status: ApprovalStatusSchema.optional() }),
      validationHook,
    ),
    async (c) => c.json(await c.get("service").listApprovals(c.req.valid("query"))),
  );

  app.post(
    "/v1/approvals/:id",
    need("approve"),
    zValidator("json", ApprovalAnswerSchema, validationHook),
    async (c) =>
      c.json(
        await c
          .get("service")
          .answerApproval(c.req.param("id"), c.req.valid("json"), actorOf(c.get("caller"))),
      ),
  );

  app.get(
    "/v1/grants",
    need("view"),
    zValidator("query", ListQuery.extend({ active: flag }), validationHook),
    async (c) => c.json(await c.get("service").listGrants(c.req.valid("query"))),
  );

  app.post(
    "/v1/grants",
    need("grant"),
    zValidator("json", GrantRequestSchema, validationHook),
    async (c) =>
      c.json(await c.get("service").createGrant(c.req.valid("json"), actorOf(c.get("caller")))),
  );

  app.post("/v1/grants/:id/revoke", need("grant"), async (c) =>
    c.json(await c.get("service").revokeGrant(c.req.param("id"), actorOf(c.get("caller")))),
  );

  app.get("/v1/agents", need("view"), async (c) => c.json(await c.get("service").agents()));

  app.get("/v1/agents/:agentId", need("view"), async (c) =>
    c.json(await c.get("service").agentDetail(c.req.param("agentId"))),
  );

  // A per-agent stop is a person's call: agent tokens can't stop or release anyone.
  app.post(
    "/v1/agents/:agentId/stop",
    need("kill"),
    zValidator("json", StopRequestSchema, validationHook),
    async (c) => {
      const { on, reason } = c.req.valid("json");
      return c.json(
        await c
          .get("service")
          .stopAgent(c.req.param("agentId"), on, reason, actorOf(c.get("caller"))),
      );
    },
  );

  // Background activity from hooks: accepted at once, stored after the response.
  app.post("/v1/activity", need("decide"), async (c) => {
    const parsed = ActivityRequestSchema.safeParse(await readJson(c));
    if (!parsed.success) {
      return c.json({ error: "Invalid request", issues: parsed.error.issues }, 400);
    }
    const caller = c.get("caller");
    void c
      .get("service")
      .recordActivity(parsed.data, caller.kind === "agent" ? { tokenId: caller.tokenId } : {})
      .catch((error) =>
        console.warn(`[leash] activity from ${parsed.data.agent.id} lost: ${String(error)}`),
      );
    return c.json({ accepted: parsed.data.items.length }, 202);
  });

  app.get(
    "/v1/sessions",
    need("view"),
    zValidator(
      "query",
      ListQuery.extend({ status: SessionStatusSchema.optional() }),
      validationHook,
    ),
    async (c) => c.json(await c.get("service").listSessions(c.req.valid("query"))),
  );

  app.get(
    "/v1/sessions/:key/timeline",
    need("view"),
    zValidator(
      "query",
      ListQuery.extend({ after: z.iso.datetime({ offset: true }).optional() }),
      validationHook,
    ),
    async (c) => c.json(await c.get("service").timeline(c.req.param("key"), c.req.valid("query"))),
  );

  app.post("/v1/sessions/:id/complete", need("complete"), async (c) => {
    // The body is optional: {"agent": …} registers a session Leash hasn't seen yet.
    const parsed = CompleteRequestSchema.safeParse(await readJson(c));
    if (!parsed.success) {
      return c.json({ error: "Invalid request", issues: parsed.error.issues }, 400);
    }
    return c.json(await c.get("service").completeSession(c.req.param("id"), parsed.data.agent));
  });

  app.get("/v1/autonomy", need("view"), async (c) => c.json(await c.get("service").autonomy()));

  app.post("/v1/autonomy/ship", need("policy"), async (c) =>
    c.json(await c.get("service").shipAutonomy(actorOf(c.get("caller")))),
  );

  app.get("/v1/capabilities", need("view"), async (c) =>
    c.json(await c.get("service").capabilities()),
  );

  app.post(
    "/v1/policies/:capability",
    need("policy"),
    zValidator("json", PolicyRequestSchema, validationHook),
    async (c) => {
      const capability = CapabilityIdSchema.safeParse(c.req.param("capability"));
      if (!capability.success) return c.json({ error: "Unknown capability." }, 404);
      return c.json(
        await c
          .get("service")
          .setPolicy(capability.data, c.req.valid("json"), actorOf(c.get("caller"))),
      );
    },
  );

  app.get("/v1/kill", need("view"), async (c) => c.json(await c.get("service").getKill()));

  // Anyone who may act can stop everything; only people can switch the stop off.
  app.post(
    "/v1/kill",
    need("killOn"),
    zValidator("json", KillRequestSchema, validationHook),
    async (c) => {
      const { on, reason } = c.req.valid("json");
      const caller = c.get("caller");
      if (!on && !permits(caller, "kill")) return c.json({ error: denied.kill }, 403);
      return c.json(await c.get("service").setKill(on, reason, actorOf(caller)));
    },
  );

  app.get("/v1/org/flagsmith", need("view"), async (c) => {
    if (!tenancy.flagsmithStatus) return c.json({ error: "Single-tenant gateway." }, 404);
    return c.json(await tenancy.flagsmithStatus(c.get("caller").orgId));
  });

  app.post("/v1/org/flagsmith/connect", need("flagsmith"), async (c) => {
    if (!tenancy.connect) return c.json({ error: "Single-tenant gateway." }, 404);
    const parsed = ConnectRequestSchema.safeParse(await readJson(c));
    if (!parsed.success) {
      return c.json({ error: "Invalid request", issues: parsed.error.issues }, 400);
    }
    const { orgId } = c.get("caller");
    const actor = actorOf(c.get("caller"));
    const connect = tenancy.connect.bind(tenancy);
    if (!c.req.header("accept")?.includes("text/event-stream")) {
      return c.json(await connect(orgId, parsed.data, actor));
    }
    // Live checklist: one `step` event per provisioning step, then `done` (or `error`).
    noIdleTimeout(c);
    return streamSSE(c, async (stream) => {
      try {
        const status = await connect(orgId, parsed.data, actor, (step) => {
          void stream.writeSSE({ event: "step", data: JSON.stringify(step) });
        });
        await stream.writeSSE({ event: "done", data: JSON.stringify(status) });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        await stream.writeSSE({ event: "error", data: JSON.stringify({ error: message }) });
      }
    });
  });

  app.get(
    "/v1/events",
    need("view"),
    zValidator("query", ListQuery.extend({ after: z.string().optional() }), validationHook),
    async (c) => {
      const service = c.get("service");
      const { limit, after } = c.req.valid("query");
      if (!c.req.header("accept")?.includes("text/event-stream")) {
        return c.json(await service.listEvents({ limit, afterId: after }));
      }
      noIdleTimeout(c);
      const resumeFrom = c.req.header("last-event-id") ?? after;
      return streamSSE(c, async (stream) => {
        const queue: LeashEvent[] = [];
        let wake: (() => void) | undefined;
        const unsubscribe = service.subscribe((event) => {
          queue.push(event);
          wake?.();
        });
        const heartbeat = setInterval(() => {
          void stream.write(`: heartbeat ${new Date().toISOString()}\n\n`);
        }, options.heartbeatMs ?? 15_000);
        stream.onAbort(() => {
          clearInterval(heartbeat);
          unsubscribe();
          wake?.();
        });
        const send = (event: LeashEvent) =>
          stream.writeSSE({ id: event.id, data: JSON.stringify(event) });

        try {
          await stream.write("retry: 3000\n\n");
          // A reconnecting EventSource sends Last-Event-ID: replay what it missed.
          const sent = new Set<string>();
          if (resumeFrom) {
            for (const event of await service.listEvents({ afterId: resumeFrom, limit: 1000 })) {
              sent.add(event.id);
              await send(event);
            }
          }
          while (!stream.aborted && !stream.closed) {
            for (let event = queue.shift(); event; event = queue.shift()) {
              if (!sent.delete(event.id)) await send(event);
            }
            await new Promise<void>((resolve) => {
              wake = resolve;
              if (queue.length || stream.aborted) resolve();
            });
            wake = undefined;
          }
        } finally {
          clearInterval(heartbeat);
          unsubscribe();
        }
      });
    },
  );

  app.notFound((c) => c.json({ error: `No route ${c.req.method} ${c.req.path}.` }, 404));

  return app;
}
