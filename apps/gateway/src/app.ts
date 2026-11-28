import { timingSafeEqual } from "node:crypto";
import { zValidator } from "@hono/zod-validator";
import {
  AgentRefSchema,
  ApprovalAnswerSchema,
  ApprovalStatusSchema,
  DecideRequestSchema,
  type LeashEvent,
} from "@leash/core";
import { parseFlagsmithWebhook, verifyFlagsmithSignature } from "@leash/flagsmith";
import type { Server } from "bun";
import { type Context, Hono, type MiddlewareHandler } from "hono";
import { cors } from "hono/cors";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import { LeashError, type LeashService } from "./service";

export interface AppOptions {
  token: string;
  consoleOrigins: string[];
  heartbeatMs?: number;
  /** Secret Flagsmith signs environment webhooks with. Without it the webhook route is off. */
  webhookSecret?: string;
  /**
   * Require the token on reads too (Authorization header, or `?token=` for EventSource). For a
   * gateway reachable beyond loopback; the Flagsmith webhook stays open but signature-checked.
   */
  lockReads?: boolean;
}

type Env = { Bindings: { server?: Server<unknown> } };

const KillRequestSchema = z.object({ on: z.boolean(), reason: z.string().max(500).optional() });
const CompleteRequestSchema = z.object({ agent: AgentRefSchema.optional() });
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

export function createApp(service: LeashService, options: AppOptions) {
  const expected = Buffer.from(`Bearer ${options.token}`);
  const tokenOk = (header: string | undefined) => {
    if (!header) return false;
    const given = Buffer.from(header);
    return given.length === expected.length && timingSafeEqual(given, expected);
  };
  const requireToken: MiddlewareHandler<Env> = async (c, next) => {
    if (!tokenOk(c.req.header("authorization"))) {
      return c.json({ error: "Send Authorization: Bearer <LEASH_TOKEN>." }, 401);
    }
    await next();
  };
  /** Reads are open, but a wrong token is still rejected rather than ignored. */
  const acceptToken: MiddlewareHandler<Env> = async (c, next) => {
    const query = c.req.query("token");
    const header = c.req.header("authorization") ?? (query ? `Bearer ${query}` : undefined);
    if (header && !tokenOk(header)) return c.json({ error: "That LEASH_TOKEN is wrong." }, 401);
    if (!header && options.lockReads) {
      return c.json({ error: "Send Authorization: Bearer <LEASH_TOKEN> (or ?token=)." }, 401);
    }
    await next();
  };

  const app = new Hono<Env>();

  app.use(
    "*",
    cors({
      origin: options.consoleOrigins,
      allowMethods: ["GET", "POST", "OPTIONS"],
      allowHeaders: ["Authorization", "Content-Type", "Last-Event-ID"],
      maxAge: 600,
    }),
  );

  app.onError((error, c) => {
    if (error instanceof LeashError) return c.json({ error: error.message }, error.status);
    console.error("[leash] unexpected error", error);
    return c.json({ error: "Leash hit an unexpected error." }, 500);
  });

  app.get("/health", async (c) => c.json(await service.health()));

  // Flagsmith calls this on every flag change; it can't send the bearer token, so the HMAC
  // signature (X-Flagsmith-Signature) is the authentication.
  app.post("/v1/flagsmith/webhook", async (c) => {
    if (!options.webhookSecret) {
      return c.json(
        { error: "Set LEASH_WEBHOOK_SECRET (bootstrap does) to accept webhooks." },
        503,
      );
    }
    const body = await c.req.text();
    if (
      !verifyFlagsmithSignature(body, c.req.header("x-flagsmith-signature"), options.webhookSecret)
    ) {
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
    service.onFlagsmithChange(change);
    return c.json({ ok: true });
  });

  app.post(
    "/v1/decide",
    requireToken,
    zValidator("json", DecideRequestSchema, validationHook),
    async (c) => {
      const request = c.req.valid("json");
      if (request.wait) noIdleTimeout(c);
      return c.json(await service.decide(request));
    },
  );

  app.get(
    "/v1/approvals",
    acceptToken,
    zValidator(
      "query",
      ListQuery.extend({ status: ApprovalStatusSchema.optional() }),
      validationHook,
    ),
    (c) => c.json(service.listApprovals(c.req.valid("query"))),
  );

  app.post(
    "/v1/approvals/:id",
    requireToken,
    zValidator("json", ApprovalAnswerSchema, validationHook),
    async (c) => c.json(await service.answerApproval(c.req.param("id"), c.req.valid("json"))),
  );

  app.get(
    "/v1/grants",
    acceptToken,
    zValidator("query", ListQuery.extend({ active: flag }), validationHook),
    (c) => c.json(service.listGrants(c.req.valid("query"))),
  );

  app.post("/v1/grants/:id/revoke", requireToken, async (c) =>
    c.json(await service.revokeGrant(c.req.param("id"))),
  );

  app.get("/v1/agents", acceptToken, async (c) => c.json(await service.agents()));

  app.post("/v1/sessions/:id/complete", requireToken, async (c) => {
    // The body is optional: {"agent": …} registers a session Leash hasn't seen yet.
    const text = await c.req.text();
    let raw: unknown = {};
    try {
      raw = text.trim() ? JSON.parse(text) : {};
    } catch {
      return c.json({ error: "Body is not JSON." }, 400);
    }
    const parsed = CompleteRequestSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: "Invalid request", issues: parsed.error.issues }, 400);
    }
    return c.json(await service.completeSession(c.req.param("id"), parsed.data.agent));
  });

  app.get("/v1/autonomy", acceptToken, async (c) => c.json(await service.autonomy()));

  app.post("/v1/autonomy/ship", requireToken, async (c) => c.json(await service.shipAutonomy()));

  app.get("/v1/capabilities", acceptToken, async (c) => c.json(await service.capabilities()));

  app.get("/v1/kill", acceptToken, async (c) => c.json(await service.getKill()));

  app.post(
    "/v1/kill",
    requireToken,
    zValidator("json", KillRequestSchema, validationHook),
    async (c) => {
      const { on, reason } = c.req.valid("json");
      return c.json(await service.setKill(on, reason));
    },
  );

  app.get(
    "/v1/events",
    acceptToken,
    zValidator("query", ListQuery.extend({ after: z.string().optional() }), validationHook),
    (c) => {
      const { limit, after } = c.req.valid("query");
      if (!c.req.header("accept")?.includes("text/event-stream")) {
        return c.json(service.listEvents({ limit, afterId: after }));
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

        await stream.write("retry: 3000\n\n");
        // A reconnecting EventSource sends Last-Event-ID: replay what it missed.
        const sent = new Set<string>();
        if (resumeFrom) {
          for (const event of service.listEvents({ afterId: resumeFrom, limit: 1000 })) {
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
        clearInterval(heartbeat);
        unsubscribe();
      });
    },
  );

  app.notFound((c) => c.json({ error: `No route ${c.req.method} ${c.req.path}.` }, 404));

  return app;
}
