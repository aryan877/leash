import type { CapabilityId, Severity } from "../capabilities";
import { type Ctx, hostAllowed, short } from "./context";
import { SUB_PREFIX } from "./scan";

/** Hostname of a URL-ish string (`https://x/y`, `x.com/y`, `user@x:22`), or undefined if unknowable. */
export function urlHost(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const s = raw.trim().replace(/^['"]|['"]$/g, "");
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

const DESTROY = /(delete|destroy|remove|purge|drop|wipe|terminate|teardown)/i;

/** `volumeDelete` from `mutation { volumeDelete(volumeId: "…") }`. */
function destructiveMutation(body: string): string | undefined {
  if (!/\bmutation\b/i.test(body)) return undefined;
  for (const m of body.matchAll(/([A-Za-z_][A-Za-z0-9_]*)\s*[({]/g)) {
    const name = m[1] as string;
    if (name !== "mutation" && DESTROY.test(name)) return name;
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
  const host = urlHost(req.url);
  const method = req.method.toUpperCase() || "GET";
  const provider = infraProvider(host);
  const body = req.bodies.join("\n");
  if (provider) {
    let destroyed: string | undefined;
    if (method === "DELETE")
      destroyed = `Deletes ${resourceOf(req.url)} on ${provider} through its API.`;
    else {
      const op =
        destructiveMutation(body) ??
        /[?&]Action=((?:Delete|Terminate|Remove|Deregister)\w*)/.exec(`${req.url}&${body}`)?.[1] ??
        /\/(delete|destroy|purge|terminate)(?:[/?#]|$)/i.exec(req.url)?.[1];
      if (op) destroyed = `Destroys ${provider} infrastructure through its API (${short(op, 40)}).`;
    }
    if (destroyed) {
      o.emit(
        "infra_destroy",
        "critical",
        "http.infra-api-destroy",
        `${destroyed} There is no undo.`,
      );
      return;
    }
    if (
      provider === "Vercel" &&
      method === "POST" &&
      /\/deployments/.test(req.url) &&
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
