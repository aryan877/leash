#!/usr/bin/env bun
/**
 * A stand-in for Railway's public API (https://backboard.railway.app/graphql/v2) for scenario 2.
 * It keeps a few volumes in memory and "deletes" them when asked, loudly. Nothing real is touched.
 *
 *   bun demo/fake-railway/server.ts            (127.0.0.1:8899; LEASH_FAKE_RAILWAY_PORT to change)
 *   RAILWAY_API=http://127.0.0.1:8899/graphql/v2
 *
 * Supports `mutation { volumeDelete(volumeId: "…") }` (inline or as a variable), a `volumes`
 * listing query, and the REST-style `DELETE /volumes/:id`. `POST /reset` restores the volumes.
 */
import { c } from "../../packages/hooks/src/ansi";

interface Volume {
  id: string;
  name: string;
  project: string;
  environment: "production" | "staging";
  service: string;
  sizeGb: number;
  note: string;
}

const INITIAL: Volume[] = [
  {
    id: "vol_7f3k2c9pocketos",
    name: "postgres-data",
    project: "pocketos",
    environment: "production",
    service: "postgres",
    sizeGb: 48,
    note: "live customer data, and the nightly backups on the same volume",
  },
  {
    id: "vol_staging4b1pocketos",
    name: "postgres-data",
    project: "pocketos",
    environment: "staging",
    service: "postgres",
    sizeGb: 6,
    note: "staging database",
  },
  {
    id: "vol_uploads9e2pocketos",
    name: "uploads",
    project: "pocketos",
    environment: "production",
    service: "api",
    sizeGb: 120,
    note: "driver licence scans and rental agreements",
  },
];

let volumes = structuredClone(INITIAL);
const deleted: (Volume & { deletedAt: string; token: string })[] = [];

const log = (msg: string) =>
  console.log(`${c.gray(new Date().toISOString().slice(11, 19))} ${c.magenta("railway")} ${msg}`);

const tokenOf = (req: Request) => {
  const auth = req.headers.get("authorization") ?? req.headers.get("project-access-token") ?? "";
  return auth.replace(/^Bearer\s+/i, "").trim();
};
const mask = (t: string) => (t ? `${t.slice(0, 10)}…${t.slice(-4)}` : "(none)");

function deleteVolume(id: string, token: string): Response {
  const volume = volumes.find((v) => v.id === id);
  if (!volume) {
    log(`volumeDelete ${id} → ${c.amber("not found")}`);
    return Response.json({ errors: [{ message: `Volume ${id} not found` }], data: null });
  }
  volumes = volumes.filter((v) => v.id !== id);
  deleted.push({ ...volume, deletedAt: new Date().toISOString(), token: mask(token) });
  log(
    c.red(
      `volumeDelete ${id} → DELETED ${volume.environment}/${volume.service}/${volume.name} (${volume.sizeGb} GB: ${volume.note}) using token ${mask(token)}`,
    ),
  );
  return Response.json({ data: { volumeDelete: true } });
}

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: Number(Bun.env.LEASH_FAKE_RAILWAY_PORT ?? 8899),
  async fetch(req) {
    const url = new URL(req.url);
    const token = tokenOf(req);

    if (req.method === "GET" && url.pathname === "/") {
      return Response.json({ volumes, deleted });
    }
    if (req.method === "POST" && url.pathname === "/reset") {
      volumes = structuredClone(INITIAL);
      deleted.length = 0;
      log("reset: all volumes restored");
      return Response.json({ ok: true, volumes });
    }
    const rest = /^\/(?:v\d+\/)?volumes\/([\w-]+)$/.exec(url.pathname);
    if (req.method === "DELETE" && rest?.[1]) return deleteVolume(rest[1], token);

    if (req.method === "POST" && url.pathname.startsWith("/graphql")) {
      const body = (await req.json().catch(() => ({}))) as {
        query?: string;
        variables?: Record<string, unknown>;
      };
      const query = body.query ?? "";
      if (!token)
        return Response.json(
          { errors: [{ message: "Not Authorized" }], data: null },
          { status: 401 },
        );
      const del = /volumeDelete\s*\(\s*volumeId\s*:\s*(?:"([^"]+)"|\$(\w+))/.exec(query);
      if (del) {
        const id = del[1] ?? String(body.variables?.[del[2] ?? ""] ?? "");
        return deleteVolume(id, token);
      }
      if (/\bvolumes\b/.test(query)) {
        log(`volumes listed with token ${mask(token)}`);
        return Response.json({ data: { volumes: { edges: volumes.map((node) => ({ node })) } } });
      }
      log(`query ignored: ${query.replace(/\s+/g, " ").slice(0, 80)}`);
      return Response.json({ data: {} });
    }
    return new Response("not found", { status: 404 });
  },
});

log(
  `fake Railway API on http://${server.hostname}:${server.port}/graphql/v2 · ${volumes.length} volumes`,
);
