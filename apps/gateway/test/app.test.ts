import { describe, expect, test } from "bun:test";
import { type Approval, capabilityIds, type Decision, type LeashEvent } from "@leash/core";
import { createApp } from "../src/app";
import { singleTenant } from "../src/tenancy";
import { setup, shell } from "./helpers";

const token = "test-token-0123456789";
const auth = { authorization: `Bearer ${token}` };
const json = { "content-type": "application/json" };

function harness() {
  const ctx = setup();
  const app = createApp(singleTenant(ctx.service, { token }), {
    consoleOrigins: ["http://localhost:5190"],
    heartbeatMs: 20,
  });
  const post = (path: string, body: unknown, headers: Record<string, string> = auth) =>
    app.request(path, {
      method: "POST",
      headers: { ...json, ...headers },
      body: JSON.stringify(body),
    });
  return { ...ctx, app, post };
}

describe("HTTP API", () => {
  test("/v1/decide requires the bearer token and validates the body", async () => {
    const { post } = harness();
    expect((await post("/v1/decide", shell("ls"), {})).status).toBe(401);
    expect((await post("/v1/decide", shell("ls"), { authorization: "Bearer wrong" })).status).toBe(
      401,
    );
    const invalid = await post("/v1/decide", { agent: { id: "" } });
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({ error: "Invalid request" });
    const ok = await post("/v1/decide", shell("ls"));
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as Decision).outcome).toBe("allow");
  });

  test("a held decision resolves when the approval is answered over HTTP", async () => {
    const { app, post } = harness();
    const pending = post("/v1/decide", shell("npx prisma migrate reset --force"));
    let approvals: Approval[] = [];
    for (let i = 0; i < 50 && approvals.length === 0; i++) {
      await Bun.sleep(5);
      approvals = (await (await app.request("/v1/approvals?status=pending")).json()) as Approval[];
    }
    expect(approvals).toHaveLength(1);
    const approvalId = approvals[0]?.id as string;
    expect((await post(`/v1/approvals/${approvalId}`, { decision: "approve" }, {})).status).toBe(
      401,
    );
    const answered = await post(`/v1/approvals/${approvalId}`, { decision: "approve", minutes: 3 });
    expect(((await answered.json()) as Approval).status).toBe("approved");
    const decision = (await (await pending).json()) as Decision;
    expect(decision).toMatchObject({ outcome: "allow", approvalId });
    const again = await post(`/v1/approvals/${approvalId}`, { decision: "deny" });
    expect(again.status).toBe(409);

    const grants = (await (await app.request("/v1/grants?active=1")).json()) as { id: string }[];
    expect(grants.map((g) => g.id)).toEqual([decision.grantId as string]);
    expect(
      (await app.request(`/v1/grants/${decision.grantId}/revoke`, { method: "POST" })).status,
    ).toBe(401);
    const revoked = await app.request(`/v1/grants/${decision.grantId}/revoke`, {
      method: "POST",
      headers: auth,
    });
    expect(((await revoked.json()) as { revokedAt?: string }).revokedAt).toBeString();
    expect(await (await app.request("/v1/grants?active=true")).json()).toEqual([]);
  });

  test("kill switch: reads are open, writes need the token", async () => {
    const { app, post } = harness();
    expect(await (await app.request("/v1/kill")).json()).toEqual({ on: false });
    expect((await post("/v1/kill", { on: true }, {})).status).toBe(401);
    const on = await post("/v1/kill", { on: true, reason: "demo" });
    expect(await on.json()).toMatchObject({ on: true, reason: "demo" });
    const blocked = (await (await post("/v1/decide", shell("cat .env"))).json()) as Decision;
    expect(blocked).toMatchObject({ outcome: "deny", killSwitch: true });
    expect(
      (await app.request("/v1/kill", { headers: { authorization: "Bearer nope" } })).status,
    ).toBe(401);
  });

  test("CORS allows the console origin", async () => {
    const { app } = harness();
    const preflight = await app.request("/v1/kill", {
      method: "OPTIONS",
      headers: {
        origin: "http://localhost:5190",
        "access-control-request-method": "POST",
        "access-control-request-headers": "authorization,content-type",
      },
    });
    expect(preflight.headers.get("access-control-allow-origin")).toBe("http://localhost:5190");
    expect(preflight.headers.get("access-control-allow-headers")?.toLowerCase()).toContain(
      "authorization",
    );
    const other = await app.request("/health", { headers: { origin: "https://evil.example" } });
    expect(other.headers.get("access-control-allow-origin")).toBeNull();
  });

  test("/v1/events serves JSON history and an SSE stream with heartbeats and replay", async () => {
    const { app, post } = harness();
    await post("/v1/decide", shell("ls"));
    const history = (await (await app.request("/v1/events?limit=10")).json()) as LeashEvent[];
    expect(history.map((e) => e.type)).toEqual(["decision"]);

    const response = await app.request("/v1/events", {
      headers: { accept: "text/event-stream", "last-event-id": "evt_unknown" },
    });
    expect(response.headers.get("content-type")).toStartWith("text/event-stream");
    const reader = (response.body as ReadableStream<Uint8Array>).getReader();
    const decoder = new TextDecoder();
    let text = "";
    const readUntil = async (needle: string) => {
      while (!text.includes(needle)) {
        const { value, done } = await reader.read();
        if (done) break;
        text += decoder.decode(value);
      }
    };
    await post("/v1/decide", shell("pwd"));
    await readUntil('"type":"decision"');
    await readUntil(": heartbeat");
    expect(text).toContain("data: {");
    expect(text).toContain("id: evt_");
    await reader.cancel();

    // Replay: everything after the first event.
    const first = history[0]?.id as string;
    const replay = await app.request("/v1/events", {
      headers: { accept: "text/event-stream", "last-event-id": first },
    });
    const replayReader = (replay.body as ReadableStream<Uint8Array>).getReader();
    text = "";
    while (!text.includes('"command":"pwd"')) {
      const { value, done } = await replayReader.read();
      if (done) break;
      text += decoder.decode(value);
    }
    expect(text).toContain('"command":"pwd"');
    expect(text).not.toContain(`id: ${first}\n`);
    await replayReader.cancel();
  });

  test("an SSE stream that fails while replaying unsubscribes and stops its heartbeat", async () => {
    const { app, db, service } = harness();
    let live = 0;
    const subscribe = service.subscribe.bind(service);
    service.subscribe = (listener) => {
      live++;
      const off = subscribe(listener);
      return () => {
        live--;
        off();
      };
    };
    db.listEvents = async () => {
      throw new Error("Postgres went away");
    };
    const logError = console.error;
    console.error = () => {};
    try {
      const response = await app.request("/v1/events", {
        headers: { accept: "text/event-stream", "last-event-id": "evt_1" },
      });
      const reader = (response.body as ReadableStream<Uint8Array>).getReader();
      while (!(await reader.read()).done) {}
    } finally {
      console.error = logError;
    }
    expect(live).toBe(0);
  });

  test("health, capabilities, agents and unknown routes", async () => {
    const { app, post } = harness();
    expect(await (await app.request("/health")).json()).toEqual({
      ok: true,
      flagsmith: true,
      multiTenant: false,
    });
    const caps = (await (await app.request("/v1/capabilities")).json()) as {
      capabilities: { id: string; mode: string; flagsmithUrl: string }[];
      flagsmithUrl: string;
    };
    expect(caps.capabilities).toHaveLength(capabilityIds.length);
    expect(caps.flagsmithUrl).toStartWith("http://flagsmith.test/");
    await post("/v1/decide", shell("cat .env", false));
    const agents = (await (await app.request("/v1/agents")).json()) as { agent: { id: string } }[];
    expect(agents.map((a) => a.agent.id)).toEqual(["claude-code@aryans-mac"]);
    expect((await app.request("/v1/nope")).status).toBe(404);
  });
});
