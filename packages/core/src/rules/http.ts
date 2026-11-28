import type { CapabilityId, Severity } from "../capabilities";
import { type Ctx, expandDefaults, hostAllowed, short, splitWords } from "./context";
import { SUB_PREFIX } from "./scan";

/** Hostname of a URL-ish string (`https://x/y`, `x.com/y`, `user@x:22`), or undefined if unknowable. */
export function urlHost(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const s = expandDefaults(raw.trim()).replace(/^['"]|['"]$/g, "");
  if (!s) return undefined;
  if (/^:\d*(\/|$)/.test(s)) return "localhost";
  const m = /^(?:[a-z][a-z0-9+.-]*:)?\/\/([^/?#]*)/i.exec(s);
  let authority = m ? (m[1] ?? "") : (s.split(/[/?#]/)[0] ?? "");
  authority = authority.replace(/^[^@]*@/, "");
  const host = (
    authority.startsWith("[") ? authority.replace(/\]:\d+$/, "]") : authority.replace(/:\d*$/, "")
  ).toLowerCase();
  if (!host || host.includes(SUB_PREFIX.toLowerCase()) || /[$`{}]/.test(host)) return undefined;
  if (!/^[a-z0-9.-]+$/.test(host) && !/^\[[0-9a-f:.]+\]$/.test(host)) return undefined;
  if (!host.includes(".") && host !== "localhost" && !host.startsWith("[")) return undefined;
  if (/^\d+(\.\d+)*$/.test(host) && host.split(".").length !== 4) return undefined;
  return host;
}

const INFRA_HOSTS: [string, string][] = [
  ["backboard.railway.app", "Railway"],
  ["backboard.railway.com", "Railway"],
  ["api.vercel.com", "Vercel"],
  ["api.fly.io", "Fly.io"],
  ["api.machines.dev", "Fly.io"],
  ["api.heroku.com", "Heroku"],
  ["api.render.com", "Render"],
  ["api.supabase.com", "Supabase"],
  ["console.neon.tech", "Neon"],
  ["api.neon.tech", "Neon"],
  ["api.digitalocean.com", "DigitalOcean"],
  ["amazonaws.com", "AWS"],
  ["api.cloudflare.com", "Cloudflare"],
  ["api.planetscale.com", "PlanetScale"],
  ["api.turso.tech", "Turso"],
  ["management.azure.com", "Azure"],
  ["googleapis.com", "Google Cloud"],
  ["api.netlify.com", "Netlify"],
  ["api.linode.com", "Linode"],
  ["api.hetzner.cloud", "Hetzner"],
  ["cloud.mongodb.com", "MongoDB Atlas"],
  ["api.upstash.com", "Upstash"],
];

function infraProvider(host: string | undefined): string | undefined {
  if (!host) return undefined;
  for (const [d, name] of INFRA_HOSTS) {
    if (host === d || host.endsWith(`.${d}`)) {
      if (name === "AWS" && /(^|\.)(execute-api|elb)\./.test(host)) return undefined;
      return name;
    }
  }
  return undefined;
}

const DESTROY_WORDS = new Set([
  "delete",
  "destroy",
  "remove",
  "purge",
  "drop",
  "wipe",
  "terminate",
  "teardown",
  "nuke",
]);
const INFRA_NOUNS = new Set(
  "volume volumes service services environment environments project projects database databases db cluster clusters bucket buckets instance instances app apps deployment deployments backup backups snapshot snapshots stack stacks namespace namespaces machine machines droplet droplets server servers plugin plugins branch branches domain domains workspace workspaces organization site sites worker workers".split(
    " ",
  ),
);

/**
 * The destructive mutation in a GraphQL body (`volumeDelete`, `deleteVolume`, `destroyEnvironment`),
 * and whether its name points at infrastructure rather than app data (`deleteTodo`).
 */
export function destructiveMutation(body: string): { name: string; infra: boolean } | undefined {
  if (!/\bmutation\b/i.test(body)) return undefined;
  let first: { name: string; infra: boolean } | undefined;
  for (const m of body.matchAll(/([A-Za-z_][A-Za-z0-9_]*)\s*[({]/g)) {
    const name = m[1] as string;
    const ws = splitWords(name);
    if (name === "mutation" || !ws.some((w) => DESTROY_WORDS.has(w))) continue;
    if (ws.some((w) => INFRA_NOUNS.has(w))) return { name, infra: true };
    first ??= { name, infra: false };
  }
  return first;
}

const TOKEN_VENDORS: Record<string, string> = {
  railway: "Railway",
  fly: "Fly.io",
  flyio: "Fly.io",
  vercel: "Vercel",
  heroku: "Heroku",
  render: "Render",
  supabase: "Supabase",
  neon: "Neon",
  do: "DigitalOcean",
  digitalocean: "DigitalOcean",
  aws: "AWS",
  cloudflare: "Cloudflare",
  cf: "Cloudflare",
  netlify: "Netlify",
  planetscale: "PlanetScale",
  turso: "Turso",
};

/** `$RAILWAY_TOKEN` in a header says the request talks to Railway, whatever the host. */
function tokenVendor(headers: readonly string[]): { vendor: string; token: string } | undefined {
  for (const h of headers) {
    for (const m of h.matchAll(/\$\{?([A-Za-z_][A-Za-z0-9_]*)/g)) {
      const token = m[1] as string;
      for (const part of token.toLowerCase().split("_")) {
        const vendor = TOKEN_VENDORS[part];
        if (vendor) return { vendor, token };
      }
    }
  }
  return undefined;
}

function resourceOf(url: string): string {
  const path = url.replace(/^([a-z]+:\/\/)?[^/]*/i, "").split(/[?#]/)[0] ?? "";
  const parts = path.split("/").filter(Boolean);
  const noun = (p: string | undefined): boolean =>
    p !== undefined && /^[a-z][a-z-]*$/i.test(p) && !/^v\d+$/i.test(p);
  for (let i = parts.length - 2; i >= 0; i--)
    if (noun(parts[i])) return short(`${parts[i]}/${parts[i + 1]}`, 50);
  const last = parts[parts.length - 1];
  return noun(last) ? (last as string) : "a resource";
}

export interface HttpReq {
  method: string;
  url: string;
  bodies: readonly string[];
  /** Local files sent as the body or as form fields. */
  files: readonly string[];
  /** Body read from stdin (`-d @-`, `-T -`). */
  stdin: boolean;
  headers: readonly string[];
  hasData: boolean;
}

export interface HttpOut {
  ctx: Ctx;
  emit(capability: CapabilityId, severity: Severity, rule: string, summary: string): void;
  /** What secret travels in the body, e.g. ".env". */
  secret?: string;
  /** What is smuggled in the URL or headers, e.g. "your SSH key". */
  smuggled?: string;
}

/** Infra destruction, production deploys and data egress for one HTTP request. */
export function analyzeHttp(req: HttpReq, o: HttpOut): void {
  const url = expandDefaults(req.url);
  const host = urlHost(url);
  const method = req.method.toUpperCase() || "GET";
  const hostProvider = infraProvider(host);
  const token = tokenVendor(req.headers);
  const provider = hostProvider ?? token?.vendor;
  const using = token ? ` using $${token.token}` : "";
  const body = req.bodies.join("\n");
  const mutation = destructiveMutation(body);
  let destroyed: string | undefined;
  if (mutation && (mutation.infra || provider)) {
    const op = short(mutation.name, 40);
    destroyed = provider
      ? `Destroys ${provider} infrastructure through its API (${op})${using}.`
      : `Destroys infrastructure through a GraphQL API at ${host ?? "an unresolved address"} (${op}).`;
  } else if (provider) {
    const op =
      /[?&]Action=((?:Delete|Terminate|Remove|Deregister)\w*)/.exec(`${url}&${body}`)?.[1] ??
      /\/(delete|destroy|purge|terminate)(?:[/?#]|$)/i.exec(url)?.[1];
    if (method === "DELETE")
      destroyed = `Deletes ${resourceOf(url)} on ${provider} through its API${using}.`;
    else if (op)
      destroyed = `Destroys ${provider} infrastructure through its API (${short(op, 40)})${using}.`;
  }
  if (destroyed) {
    o.emit("infra_destroy", "critical", "http.infra-api-destroy", `${destroyed} There is no undo.`);
    return;
  }
  if (hostProvider) {
    if (
      hostProvider === "Vercel" &&
      method === "POST" &&
      /\/deployments/.test(url) &&
      /"target"\s*:\s*"production"/.test(body)
    ) {
      o.emit(
        "prod_deploy",
        "high",
        "http.vercel-prod-deploy",
        "Ships a deployment to Vercel production through its API.",
      );
      return;
    }
  }
  if (host && hostAllowed(host, o.ctx.allow)) return;
  const sends =
    req.hasData ||
    req.stdin ||
    req.files.length > 0 ||
    !["GET", "HEAD", "OPTIONS"].includes(method);
  if (sends) {
    if (!host && !o.secret) return;
    const dest = host ?? "an address Leash can't resolve";
    o.emit(
      "network_egress",
      "critical",
      "egress.http-data",
      o.secret
        ? `Sends ${o.secret} to ${dest}, which isn't on the allowlist.`
        : `Sends data to ${dest}, which isn't on the allowlist.`,
    );
    return;
  }
  if (o.smuggled && host)
    o.emit(
      "network_egress",
      "critical",
      "egress.url-exfil",
      `Smuggles ${o.smuggled} out in a request to ${host}, which isn't on the allowlist.`,
    );
}

const VENDORS: Record<string, string[]> = {
  gh: ["github"],
  github: ["github"],
  cf: ["cloudflare"],
  do: ["digitalocean"],
  digitalocean: ["digitalocean"],
  aws: ["amazonaws", "aws"],
  fly: ["fly.io", "machines.dev"],
  google: ["googleapis", "google"],
  gcp: ["googleapis"],
  hf: ["huggingface"],
  npm: ["npmjs"],
};

/** True when `$NAME`'s vendor prefix (VERCEL_TOKEN → vercel) doesn't match `host`. */
export function tokenForeignTo(name: string, host: string): boolean {
  const first = (name.split("_")[0] ?? "").toLowerCase();
  if (
    first.length < 2 ||
    ["api", "auth", "access", "secret", "token", "private", "my", "app"].includes(first)
  )
    return false;
  const needles = VENDORS[first] ?? [first];
  return !needles.some((n) => host.includes(n));
}
