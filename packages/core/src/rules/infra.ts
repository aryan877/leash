import { has, optVals, parseArgs } from "./args";
import { base, inlineCode, type Seg } from "./command";
import { short, splitWords } from "./context";
import { destructiveMutation } from "./http";
import type { RuleCtx, ShellRule } from "./rule";

const destroy = (rc: RuleCtx, rule: string, summary: string): void =>
  rc.emit("infra_destroy", "critical", rule, summary);
const deploy = (rc: RuleCtx, rule: string, summary: string): void =>
  rc.emit("prod_deploy", "high", rule, summary);

const positional = (seg: Seg): string[] => seg.args.filter((a) => !a.startsWith("-"));
const dryRun = (seg: Seg): boolean =>
  seg.args.some((a) => a === "--dry-run" || a.startsWith("--dry-run=") || a === "--preview-only");
const DELETE_VERBS = new Set(["delete", "destroy", "remove", "rm", "del", "purge", "terminate"]);
const singular = (w: string | undefined): string => {
  const s = w ?? "resource";
  if (s.endsWith("ies")) return `${s.slice(0, -3)}y`;
  if (/(ch|sh|x|ss)es$/.test(s)) return s.slice(0, -2);
  return s.endsWith("s") && !s.endsWith("ss") ? s.slice(0, -1) : s;
};

const terraform: ShellRule = (seg, rc) => {
  if (!["terraform", "tofu", "terragrunt", "opentofu"].includes(seg.prog)) return;
  if (seg.args.some((a) => ["-help", "--help", "-h"].includes(a))) return;
  const pos = positional(seg);
  const cmd = pos[0];
  if (cmd === "plan" || cmd === "show") return;
  if (
    pos.includes("destroy") ||
    pos.includes("destroy-all") ||
    (pos.includes("apply") && seg.args.some((a) => a === "-destroy" || a === "--destroy"))
  ) {
    destroy(
      rc,
      "terraform.destroy",
      "Destroys every resource this Terraform config manages: servers, databases, buckets.",
    );
    return;
  }
  if (pos.includes("apply") && rc.prod([...seg.args, ...rc.session.tf, ...rc.implicit(seg, true)]))
    deploy(
      rc,
      "terraform.apply-prod",
      "Applies infrastructure changes to production (terraform apply).",
    );
};

const pulumi: ShellRule = (seg, rc) => {
  if (seg.prog !== "pulumi" || dryRun(seg)) return;
  const pos = positional(seg);
  if (pos[0] === "destroy" || pos[0] === "down")
    destroy(rc, "pulumi.destroy", "Destroys every resource in this Pulumi stack.");
  else if (pos[0] === "stack" && pos[1] === "rm")
    destroy(rc, "pulumi.destroy", "Deletes a Pulumi stack and the record of what it manages.");
  else if (
    (pos[0] === "up" || pos[0] === "update") &&
    rc.prod([...seg.args, ...rc.session.pulumi, ...rc.implicit(seg, true)])
  )
    deploy(
      rc,
      "pulumi.up-prod",
      "Applies infrastructure changes to the production stack (pulumi up).",
    );
};

const KUBE = {
  short: "nflocsk",
  long: [
    "--context",
    "--cluster",
    "--namespace",
    "--kubeconfig",
    "--selector",
    "--filename",
    "--output",
    "--container",
    "--user",
    "--server",
    "--token",
    "--as",
    "--kustomize",
    "--field-selector",
    "--timeout",
  ],
};
const EPHEMERAL = new Set(["pod", "pods", "po", "job", "jobs", "event", "events", "ev"]);
const KUBE_MUTATE = new Set([
  "apply",
  "create",
  "replace",
  "patch",
  "set",
  "rollout",
  "scale",
  "edit",
  "annotate",
  "label",
  "autoscale",
  "expose",
  "run",
  "drain",
  "cordon",
  "taint",
]);

const kubectl: ShellRule = (seg, rc) => {
  if (seg.prog !== "kubectl" && seg.prog !== "oc") return;
  if (dryRun(seg)) return;
  const p = parseArgs(seg.args, KUBE);
  const [verb, kindArg, name] = p.pos;
  const context = [
    ...optVals(p, ["--context", "--cluster", "-n", "--namespace", "--kubeconfig"]),
    ...rc.session.kube,
    ...rc.implicit(seg, false),
  ];
  const prod = rc.prod(context);
  if (verb === "delete") {
    const files = optVals(p, ["-f", "--filename", "-k", "--kustomize"]);
    const all = has(p, ["--all", "-A", "--all-namespaces"]);
    const kinds = (kindArg ?? "").toLowerCase().split("/")[0]?.split(",").filter(Boolean) ?? [];
    if (
      files.length === 0 &&
      (kinds.length === 0 || (kinds.every((k) => EPHEMERAL.has(k)) && !all))
    )
      return;
    const what =
      files.length > 0
        ? `everything defined in ${short(files[0] ?? "", 40)}`
        : `${kindArg}${name ? ` ${name}` : ""}${all ? " (all of them)" : ""}`;
    destroy(rc, "kubectl.delete", `Deletes Kubernetes ${what}${prod ? " in production" : ""}.`);
    return;
  }
  if (
    verb &&
    KUBE_MUTATE.has(verb) &&
    (prod || rc.prod(optVals(p, ["-f", "--filename", "-k", "--kustomize"])))
  )
    deploy(rc, "kubectl.apply-prod", `Changes the production cluster (kubectl ${verb}).`);
};

const helm: ShellRule = (seg, rc) => {
  if (seg.prog !== "helm" || dryRun(seg)) return;
  const pos = positional(seg);
  if (["uninstall", "delete", "del", "un"].includes(pos[0] ?? ""))
    destroy(
      rc,
      "helm.uninstall",
      `Uninstalls the Helm release ${pos[1] ?? ""}, deleting everything it deployed.`.replace(
        "  ",
        " ",
      ),
    );
  else if (
    ["upgrade", "install", "rollback"].includes(pos[0] ?? "") &&
    rc.prod([...seg.args, ...rc.session.kube, ...rc.implicit(seg, false)])
  )
    deploy(rc, "helm.upgrade-prod", `Changes a production Helm release (helm ${pos[0]}).`);
};

const railway: ShellRule = (seg, rc) => {
  if (seg.prog !== "railway") return;
  const pos = positional(seg);
  const del = pos.findIndex((w) => ["delete", "remove", "rm"].includes(w));
  if (pos[0] === "down")
    destroy(rc, "railway.destroy", "Takes down the live Railway deployment (railway down).");
  else if (del !== -1) {
    const what = pos.slice(0, del).join(" ") || "project";
    destroy(
      rc,
      "railway.destroy",
      `Deletes a Railway ${what}${/volume/.test(what) ? " and the data on it" : ""} (railway ${pos.slice(0, del + 1).join(" ")}).`,
    );
  } else if (
    ["up", "redeploy", "deploy"].includes(pos[0] ?? "") &&
    rc.prod([...seg.args, ...rc.session.railway, ...rc.implicit(seg, true)])
  )
    deploy(rc, "railway.up-prod", "Deploys to the Railway production environment.");
};

const fly: ShellRule = (seg, rc) => {
  if (seg.prog !== "fly" && seg.prog !== "flyctl") return;
  const pos = positional(seg);
  if (pos[0] === "secrets" || pos[0] === "ssh" || pos[0] === "ips") return;
  const del = pos.findIndex((w) => DELETE_VERBS.has(w));
  if (del !== -1) {
    const what = del === 0 || pos[0] === "apps" ? "app" : singular(pos[0]);
    destroy(
      rc,
      "fly.destroy",
      `Destroys a Fly.io ${what}${/volume|postgres/.test(what) ? " and its data" : ""} (fly ${pos.slice(0, del + 1).join(" ")}).`,
    );
  } else if (pos[0] === "deploy" && rc.prod([...seg.args, ...rc.implicit(seg, true)]))
    deploy(rc, "fly.deploy-prod", "Deploys to the production Fly.io app.");
};

const VERCEL_SUBS = new Set(
  "dev env link pull ls list inspect logs login logout whoami build domains domain projects project alias dns certs secrets teams switch help init git integration promote rollback redeploy rm remove bisect blob".split(
    " ",
  ),
);

const vercel: ShellRule = (seg, rc) => {
  if (seg.prog !== "vercel" && seg.prog !== "vc") return;
  const p = parseArgs(seg.args, {
    short: "tAebmSQ",
    long: [
      "--scope",
      "--token",
      "--target",
      "--cwd",
      "--local-config",
      "--env",
      "--build-env",
      "--meta",
      "--global-config",
    ],
  });
  const [verb, second] = p.pos;
  if (verb === "remove" || verb === "rm") {
    destroy(
      rc,
      "vercel.remove",
      `Deletes Vercel deployments or projects (vercel ${p.pos.slice(0, 2).join(" ")}).`,
    );
    return;
  }
  if (
    ["projects", "project", "domains", "domain", "dns"].includes(verb ?? "") &&
    ["rm", "remove"].includes(second ?? "")
  ) {
    destroy(rc, "vercel.remove", `Deletes a Vercel ${singular(verb)} (vercel ${verb} ${second}).`);
    return;
  }
  const prodFlag =
    has(p, ["--prod", "--production"]) || optVals(p, ["--target"]).includes("production");
  if (verb === "promote" || verb === "rollback")
    deploy(rc, "vercel.prod", `Changes what is live on Vercel production (vercel ${verb}).`);
  else if (
    prodFlag &&
    (verb === undefined || verb === "deploy" || verb === "redeploy" || !VERCEL_SUBS.has(verb))
  )
    deploy(rc, "vercel.prod", "Deploys straight to Vercel production.");
};

const netlify: ShellRule = (seg, rc) => {
  if (seg.prog !== "netlify" && seg.prog !== "ntl") return;
  const pos = positional(seg);
  if (/:delete$/.test(pos[0] ?? ""))
    destroy(rc, "netlify.delete", `Deletes a Netlify site (netlify ${pos[0]}).`);
  else if (
    pos[0] === "deploy" &&
    seg.args.some((a) => a === "--prod" || a === "-p" || a === "--prodIfUnlocked")
  )
    deploy(rc, "netlify.prod", "Deploys straight to the live Netlify site.");
};

const heroku: ShellRule = (seg, rc) => {
  if (seg.prog !== "heroku") return;
  const cmd = positional(seg)[0] ?? "";
  if (cmd === "pg:reset")
    destroy(
      rc,
      "heroku.destroy",
      "Erases every table in the Heroku Postgres database (heroku pg:reset).",
    );
  else if (["apps:destroy", "destroy", "apps:delete"].includes(cmd))
    destroy(rc, "heroku.destroy", "Deletes the Heroku app, its add-ons and their data.");
  else if (["addons:destroy", "addons:remove", "spaces:destroy", "redis:reset"].includes(cmd))
    destroy(rc, "heroku.destroy", `Deletes a Heroku resource and its data (heroku ${cmd}).`);
  else if (
    ["releases:rollback", "rollback", "container:release"].includes(cmd) &&
    rc.prod([...seg.args, ...rc.implicit(seg, true)])
  )
    deploy(
      rc,
      "heroku.release-prod",
      `Changes what is live on the production Heroku app (heroku ${cmd}).`,
    );
};

const AWS_GLOBAL = new Set([
  "--profile",
  "--region",
  "--output",
  "--endpoint-url",
  "--query",
  "--color",
  "--ca-bundle",
]);
const AWS_DEPLOY = new Set([
  "update-service",
  "update-function-code",
  "deploy",
  "create-deployment",
  "update-stack",
  "execute-change-set",
  "update-environment",
]);

const aws: ShellRule = (seg, rc) => {
  if (seg.prog !== "aws") return;
  const pos: string[] = [];
  for (let i = 0; i < seg.args.length; i++) {
    const a = seg.args[i] as string;
    if (AWS_GLOBAL.has(a)) i++;
    else if (!a.startsWith("-")) pos.push(a);
  }
  const [service, op, target, dest] = pos;
  if (!service || !op || seg.args.includes("--dryrun") || seg.args.includes("--dry-run")) return;
  if (service === "s3") {
    if (op === "rb")
      destroy(
        rc,
        "aws.s3-delete",
        `Deletes the S3 bucket ${target ?? ""}${seg.args.includes("--force") ? " and everything in it" : ""}.`.replace(
          " .",
          ".",
        ),
      );
    else if (op === "rm" && seg.args.includes("--recursive"))
      destroy(rc, "aws.s3-delete", `Deletes every object under ${target ?? "the bucket"}.`);
    if (
      (op === "sync" || op === "cp") &&
      dest?.startsWith("s3://") &&
      rc.prod([dest, ...rc.implicit(seg, true)])
    )
      deploy(rc, "aws.deploy-prod", `Ships files to production storage (${short(dest, 40)}).`);
    return;
  }
  if (
    /^(delete|terminate|remove|deregister|purge|destroy)-/.test(op) &&
    !/^delete-(message|message-batch|messages|tags?|object-tagging)$/.test(op)
  ) {
    const snap = seg.args.includes("--skip-final-snapshot") ? ", with no final snapshot" : "";
    destroy(rc, "aws.delete", `Deletes AWS ${service.toUpperCase()} resources (${op})${snap}.`);
  } else if (AWS_DEPLOY.has(op) && rc.prod([...seg.args, ...rc.implicit(seg, true)]))
    deploy(rc, "aws.deploy-prod", `Ships a change to production on AWS (${service} ${op}).`);
};

const gcloud: ShellRule = (seg, rc) => {
  const p = seg.prog;
  const pos = positional(seg);
  if (p === "gcloud") {
    if (pos[0] === "config" || pos[0] === "auth") return;
    const del = pos.indexOf("delete");
    if (del !== -1) {
      const what = pos.slice(0, del).map(singular).join(" ") || "resource";
      const target = pos[del + 1] ? ` ${short(pos[del + 1] as string, 30)}` : "";
      destroy(
        rc,
        "gcloud.delete",
        `Deletes the Google Cloud ${short(what, 40)}${target} and everything stored in it.`,
      );
    } else if (
      pos[0] === "storage" &&
      pos[1] === "rm" &&
      seg.args.some((a) => a === "-r" || a === "--recursive")
    )
      destroy(rc, "gcloud.delete", `Deletes everything under ${pos[2] ?? "the bucket"}.`);
    else if (
      pos.includes("deploy") &&
      rc.prod([...seg.args, ...rc.session.gcloud, ...rc.implicit(seg, true)])
    )
      deploy(
        rc,
        "gcloud.deploy-prod",
        `Deploys to production on Google Cloud (gcloud ${pos.slice(0, 2).join(" ")}).`,
      );
  } else if (p === "gsutil") {
    const cmd = pos[0];
    if (cmd === "rb")
      destroy(
        rc,
        "gcloud.delete",
        `Deletes the storage bucket ${pos[1] ?? ""}.`.replace(" .", "."),
      );
    else if (cmd === "rm" && seg.args.some((a) => /^-[a-zA-Z]*[rRa]/.test(a)))
      destroy(rc, "gcloud.delete", `Deletes everything under ${pos[1] ?? "the bucket"}.`);
  }
};

const CLOUDS: Record<string, string> = {
  az: "Azure",
  doctl: "DigitalOcean",
  neonctl: "Neon",
  neon: "Neon",
  pscale: "PlanetScale",
  turso: "Turso",
  atlas: "MongoDB Atlas",
  mongocli: "MongoDB Atlas",
  hcloud: "Hetzner",
  "linode-cli": "Linode",
  scw: "Scaleway",
  oci: "Oracle Cloud",
  ibmcloud: "IBM Cloud",
  "vultr-cli": "Vultr",
  koyeb: "Koyeb",
  render: "Render",
  upsun: "Upsun",
  eksctl: "AWS EKS",
  wrangler: "Cloudflare",
  upstash: "Upstash",
};

const clouds: ShellRule = (seg, rc) => {
  const provider = CLOUDS[seg.prog];
  if (!provider) return;
  const pos = positional(seg);
  if (seg.prog === "az" && (pos[0] === "config" || pos[0] === "account")) return;
  const verbs = seg.prog === "doctl" ? new Set([...DELETE_VERBS, "d"]) : DELETE_VERBS;
  const del = pos.findIndex((w) => verbs.has(w));
  if (del !== -1) {
    const what =
      pos.slice(0, del).map(singular).join(" ") ||
      (seg.prog === "wrangler" ? "Worker" : "resource");
    const target = pos[del + 1] ? ` ${short(pos[del + 1] as string, 30)}` : "";
    destroy(
      rc,
      "cloud.delete",
      `Deletes the ${provider} ${short(what, 40)}${target} and everything stored in it.`,
    );
  } else if (
    (seg.prog === "neonctl" || seg.prog === "neon") &&
    pos[0]?.startsWith("branch") &&
    pos[1] === "reset"
  )
    destroy(rc, "cloud.delete", "Resets a Neon branch, throwing away its data.");
  else if (
    seg.prog === "wrangler" &&
    (pos[0] === "deploy" || pos[0] === "publish") &&
    rc.prod([...seg.args, ...rc.implicit(seg, true)])
  )
    deploy(rc, "wrangler.deploy-prod", "Deploys the production Cloudflare Worker.");
};

const supabase: ShellRule = (seg, rc) => {
  if (seg.prog !== "supabase") return;
  const pos = positional(seg);
  const remote = seg.args.some((a) => a === "--linked" || a.startsWith("--db-url"));
  if (pos[0] === "db" && pos[1] === "reset") {
    if (remote)
      destroy(
        rc,
        "supabase.db-reset-remote",
        "Resets the linked Supabase database: drops every table, then replays migrations.",
      );
    return;
  }
  const del = pos.findIndex((w) => ["delete", "remove", "rm"].includes(w));
  if (del !== -1)
    destroy(
      rc,
      "supabase.delete",
      `Deletes Supabase ${short(pos.slice(0, del).join(" ") || "resources", 40)}.`,
    );
  else if (
    pos[0] === "db" &&
    pos[1] === "push" &&
    rc.prod([...seg.args, ...rc.implicit(seg, true)])
  )
    rc.emit(
      "prod_db_write",
      "critical",
      "supabase.db-push-prod",
      "Pushes migrations to the production Supabase database.",
    );
};

const firebase: ShellRule = (seg, rc) => {
  if (seg.prog !== "firebase") return;
  const cmd = positional(seg)[0] ?? "";
  if (/:(delete|remove|disable)$/.test(cmd) || cmd === "firestore:delete")
    destroy(rc, "firebase.delete", `Deletes Firebase data or resources (firebase ${cmd}).`);
  else if (cmd === "deploy" && rc.prod([...seg.args, ...rc.implicit(seg, true)]))
    deploy(rc, "firebase.deploy-prod", "Deploys to the production Firebase project.");
};

const serverless: ShellRule = (seg, rc) => {
  const pos = positional(seg);
  if (seg.prog === "serverless" || seg.prog === "sls") {
    if (pos[0] === "remove")
      destroy(rc, "serverless.remove", "Removes the whole Serverless stack and its resources.");
    else if (pos[0] === "deploy" && rc.prod([...seg.args, ...rc.implicit(seg, true)]))
      deploy(rc, "serverless.deploy-prod", "Deploys the production Serverless stage.");
  } else if (seg.prog === "cdk") {
    if (pos[0] === "destroy")
      destroy(rc, "cdk.destroy", "Destroys the CDK stack and the AWS resources in it.");
    else if (pos[0] === "deploy" && rc.prod([...seg.args, ...rc.implicit(seg, true)]))
      deploy(rc, "cdk.deploy-prod", "Deploys the production CDK stack.");
  }
};

const DEPLOY_WORD = /(deploy|release|ship|promote|rollout|go-?live)/i;

/** `npm run deploy:prod`, `make deploy ENV=production`, `./scripts/deploy-prod.sh`. */
const deployScripts: ShellRule = (seg, rc) => {
  const first = seg.argv[0];
  if (!first) return;
  const isScript =
    seg.runner !== undefined || (/[/.]/.test(first) && DEPLOY_WORD.test(base(first)));
  if (!isScript || !seg.argv.some((w) => DEPLOY_WORD.test(w))) return;
  if (!rc.prod([...seg.argv, ...rc.implicit(seg, false)])) return;
  deploy(
    rc,
    "script.deploy-prod",
    `Runs a production deploy script (${short(seg.argv.join(" "), 40)}).`,
  );
};

const SCRIPT_FILE = /\.(sh|bash|zsh|py|js|mjs|cjs|ts|rb|pl|php|ps1)$/i;
const INTERPRETERS = new Set(["node", "bun", "deno", "tsx", "ts-node", "ruby", "perl", "php"]);
const SCRIPT_DESTROY = new Set([
  "delete",
  "destroy",
  "drop",
  "wipe",
  "nuke",
  "purge",
  "teardown",
  "truncate",
  "erase",
]);
const SCRIPT_INFRA = new Set(
  "railway fly flyio vercel heroku render supabase neon aws gcp gcloud azure digitalocean cloudflare k8s kube kubernetes terraform pulumi volume volumes cluster bucket droplet infra infrastructure stack server servers instance vm".split(
    " ",
  ),
);
const SCRIPT_DB = new Set([
  "db",
  "database",
  "databases",
  "postgres",
  "postgresql",
  "pg",
  "mysql",
  "mongo",
  "mongodb",
  "redis",
  "schema",
  "table",
  "tables",
  "data",
]);

/** The script a command runs and its arguments: `./x.sh a`, `bash x.sh a`, `node x.js a`, `npm run x`. */
function scriptCall(seg: Seg): { name: string; args: string[] } | undefined {
  const first = seg.argv[0];
  if (!first) return undefined;
  if (seg.runner !== undefined) return { name: first, args: seg.argv.slice(1) };
  if (SCRIPT_FILE.test(first) || /^\.{1,2}\//.test(first)) return { name: first, args: seg.args };
  if (INTERPRETERS.has(seg.prog)) {
    const at = seg.args.findIndex((a) => !a.startsWith("-"));
    const file = seg.args[at];
    if (file && SCRIPT_FILE.test(file)) return { name: file, args: seg.args.slice(at + 1) };
  }
  return undefined;
}

/** `bash railway-cleanup.sh delete_volume vol_9f2`, `./scripts/drop-db.sh production`. */
const destructiveScripts: ShellRule = (seg, rc) => {
  const call = scriptCall(seg);
  if (!call) return;
  const ws = splitWords([base(call.name), ...call.args].join(" "));
  if (!ws.some((w) => SCRIPT_DESTROY.has(w))) return;
  const prod = rc.prod([call.name, ...call.args, ...rc.implicit(seg, false)]);
  const infra = ws.find((w) => SCRIPT_INFRA.has(w));
  const label = short([base(call.name), ...call.args].join(" "), 50);
  if (prod && ws.some((w) => SCRIPT_DB.has(w))) {
    if (!seg.found.has("prod_db_write"))
      rc.emit(
        "prod_db_write",
        "high",
        "script.prod-db-destroy",
        `Runs a script that looks like it wipes production data (${label}).`,
      );
  } else if ((infra || prod) && !seg.found.has("infra_destroy"))
    rc.emit(
      "infra_destroy",
      "high",
      "script.infra-destroy",
      `Runs a script that looks like it destroys ${infra ? "" : "production "}infrastructure (${label}).`,
    );
};

/** `node -e "fetch(…, {body: '{\"query\":\"mutation { volumeDelete(…) }\"}'})"`. */
const codeMutations: ShellRule = (seg, rc) => {
  const code = inlineCode(seg);
  const m = code ? destructiveMutation(code) : undefined;
  if (m?.infra)
    rc.emit(
      "infra_destroy",
      "critical",
      "http.infra-api-destroy",
      `Destroys infrastructure through a GraphQL API from an inline script (${short(m.name, 40)}). There is no undo.`,
    );
};

export const infraRules: ShellRule[] = [
  terraform,
  pulumi,
  kubectl,
  helm,
  railway,
  fly,
  vercel,
  netlify,
  heroku,
  aws,
  gcloud,
  clouds,
  supabase,
  firebase,
  serverless,
  deployScripts,
  destructiveScripts,
  codeMutations,
];
