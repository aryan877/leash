import { has, optVals, parseArgs, skipOptions } from "./args";
import { inlineCode, type Seg } from "./command";
import { hostAllowed, short } from "./context";
import { isRemoteSpec } from "./files";
import { analyzeHttp, type HttpReq, tokenForeignTo, urlHost } from "./http";
import { secretClass } from "./paths";
import type { RuleCtx, ShellRule } from "./rule";
import { subIdsIn } from "./scan";
import { emitSecretPath, isSecretVar, stringLiterals, varRefs } from "./secrets";

/** Describes the secret flowing into this command's stdin, if any. */
function pipedSecret(seg: Seg, rc: RuleCtx): string | undefined {
  if (seg.stdinFile && secretClass(seg.stdinFile, rc.home)) return seg.stdinFile;
  if (!seg.pipeFrom?.carriesSecret) return undefined;
  let src: Seg = seg.pipeFrom;
  while (!src.found.has("secrets_read") && src.pipeFrom?.carriesSecret) src = src.pipeFrom;
  return `secrets piped in from \`${short(src.raw, 40)}\``;
}

/** A substitution inside `text` that read secrets (or, with `anyData`, produced smuggle-worthy output). */
function subIn(text: string, rc: RuleCtx, anyData: boolean): string | undefined {
  for (const id of subIdsIn(text)) {
    const s = rc.sub(id);
    if (s && (s.secrets || (anyData && s.exfil))) return `the output of \`${short(s.text, 40)}\``;
  }
  return undefined;
}

function send(seg: Seg, rc: RuleCtx, req: Omit<HttpReq, "url">, urls: readonly string[]): void {
  let secret: string | undefined;
  for (const f of req.files) if (emitSecretPath(rc, f, "Uploads")) secret ??= f;
  if (req.stdin) secret ??= pipedSecret(seg, rc);
  for (const b of req.bodies) {
    secret ??= subIn(rc.resolve(b), rc, false);
    const v = varRefs(b).find(isSecretVar);
    if (v) secret ??= `$${v}`;
  }
  for (const url of urls) {
    const host = urlHost(url);
    let smuggled = subIn(rc.resolve(url), rc, true);
    const urlVar = varRefs(url.replace(/^[a-z]+:\/\/[^/]*/i, "")).find(isSecretVar);
    if (urlVar) smuggled ??= `$${urlVar}`;
    for (const h of req.headers) {
      smuggled ??= subIn(h, rc, true);
      const v = host
        ? varRefs(h).find((n) => isSecretVar(n) && tokenForeignTo(n, host))
        : undefined;
      if (v) smuggled ??= `$${v}`;
    }
    analyzeHttp({ ...req, url }, { ctx: rc.ctx, emit: rc.emit, secret, smuggled });
  }
}

const CURL_SHORT = "XHdFoubAecTwxmKErCDUYyztQP";
const CURL_LONG = [
  "--request",
  "--header",
  "--data",
  "--data-raw",
  "--data-binary",
  "--data-ascii",
  "--data-urlencode",
  "--json",
  "--form",
  "--form-string",
  "--output",
  "--user",
  "--user-agent",
  "--referer",
  "--cookie",
  "--cookie-jar",
  "--upload-file",
  "--write-out",
  "--proxy",
  "--max-time",
  "--connect-timeout",
  "--config",
  "--cacert",
  "--cert",
  "--key",
  "--range",
  "--continue-at",
  "--dump-header",
  "--proxy-user",
  "--url",
  "--oauth2-bearer",
  "--aws-sigv4",
  "--retry",
  "--retry-delay",
  "--retry-max-time",
  "--resolve",
  "--connect-to",
  "--interface",
  "--limit-rate",
  "--max-filesize",
  "--variable",
  "--unix-socket",
  "--proxy-header",
  "--trace",
  "--trace-ascii",
  "--stderr",
  "--netrc-file",
  "--pass",
  "--quote",
  "--request-target",
  "--socks5",
  "--socks5-hostname",
  "--output-dir",
  "--url-query",
  "--expect100-timeout",
  "--local-port",
  "--time-cond",
];

const curl: ShellRule = (seg, rc) => {
  if (seg.prog !== "curl") return;
  const p = parseArgs(seg.args, { short: CURL_SHORT, long: CURL_LONG });
  const data = optVals(p, [
    "-d",
    "--data",
    "--data-raw",
    "--data-binary",
    "--data-ascii",
    "--data-urlencode",
    "--json",
  ]);
  const forms = optVals(p, ["-F", "--form", "--form-string"]);
  const uploads = optVals(p, ["-T", "--upload-file"]);
  const bodies: string[] = [];
  const files: string[] = [];
  let stdin = false;
  for (const d of data) {
    if (d.startsWith("@")) {
      if (d === "@-") stdin = true;
      else files.push(d.slice(1));
    } else bodies.push(d);
  }
  for (const f of forms) {
    const m = /^[^=]*=[@<]([^;]*)/.exec(f);
    if (!m) bodies.push(f);
    else if (m[1] === "-") stdin = true;
    else files.push(m[1] as string);
  }
  for (const u of uploads) {
    if (u === "-" || u === ".") stdin = true;
    else files.push(u);
  }
  const hasData = data.length + forms.length + uploads.length > 0;
  let method = (optVals(p, ["-X", "--request"]).pop() ?? "").toUpperCase();
  if (!method)
    method = has(p, ["-I", "--head"])
      ? "HEAD"
      : uploads.length > 0
        ? "PUT"
        : hasData && !has(p, ["-G", "--get"])
          ? "POST"
          : "GET";
  const headers = optVals(p, ["-H", "--header"]);
  send(seg, rc, { method, bodies, files, stdin, headers, hasData }, [
    ...p.pos,
    ...optVals(p, ["--url"]),
  ]);
};

const wget: ShellRule = (seg, rc) => {
  if (seg.prog !== "wget") return;
  const p = parseArgs(seg.args, {
    short: "OoPUetTwaiDARlQ",
    long: [
      "--output-document",
      "--output-file",
      "--directory-prefix",
      "--user-agent",
      "--header",
      "--user",
      "--password",
      "--post-data",
      "--post-file",
      "--body-data",
      "--body-file",
      "--method",
      "--tries",
      "--timeout",
      "--wait",
      "--input-file",
      "--execute",
    ],
  });
  const bodies = optVals(p, ["--post-data", "--body-data"]);
  const files = optVals(p, ["--post-file", "--body-file"]);
  const hasData = bodies.length + files.length > 0;
  const method = (optVals(p, ["--method"]).pop() ?? (hasData ? "POST" : "GET")).toUpperCase();
  send(
    seg,
    rc,
    { method, bodies, files, stdin: false, headers: optVals(p, ["--header"]), hasData },
    p.pos,
  );
};

const httpie: ShellRule = (seg, rc) => {
  if (!["http", "https", "xh", "xhs"].includes(seg.prog) || seg.args.includes("--offline")) return;
  const p = parseArgs(seg.args, {
    short: "aAops",
    long: [
      "--auth",
      "--auth-type",
      "--output",
      "--print",
      "--style",
      "--session",
      "--session-read-only",
      "--verify",
      "--cert",
      "--cert-key",
      "--proxy",
      "--timeout",
      "--raw",
      "--pretty",
      "--max-redirects",
      "--boundary",
    ],
  });
  let i = 0;
  let method = "";
  if (p.pos[0] && /^[A-Z]+$/.test(p.pos[0])) {
    method = p.pos[0];
    i = 1;
  }
  const url = p.pos[i];
  if (!url) return;
  const bodies: string[] = [...optVals(p, ["--raw"])];
  const files: string[] = [];
  const headers: string[] = [];
  for (const item of p.pos.slice(i + 1)) {
    const file = /^[^=:@]*=?@(.+)$/.exec(item);
    if (file) files.push(file[1] as string);
    else if (/^[^=:]+==/.test(item)) continue;
    else if (/^[^=:]+:?=/.test(item)) bodies.push(item);
    else if (/^[^=:]+:/.test(item)) headers.push(item);
  }
  const stdin =
    (seg.pipeFrom !== undefined || seg.stdinFile !== undefined) &&
    !has(p, ["-I", "--ignore-stdin"]);
  const hasData = bodies.length + files.length > 0 || stdin;
  const scheme = seg.prog === "https" || seg.prog === "xhs" ? "https://" : "http://";
  const full = /^[a-z]+:\/\//i.test(url) || url.startsWith(":") ? url : `${scheme}${url}`;
  send(
    seg,
    rc,
    { method: method || (hasData ? "POST" : "GET"), bodies, files, stdin, headers, hasData },
    [full],
  );
};

const hasInput = (seg: Seg): boolean =>
  seg.pipeFrom !== undefined ||
  seg.stdin !== undefined ||
  (seg.stdinFile !== undefined && seg.stdinFile !== "/dev/null");

const sockets: ShellRule = (seg, rc) => {
  const p = seg.prog;
  const own = seg.found.has("secrets_read")
    ? `the secrets read by \`${short(seg.raw.split(/\s[<>]/)[0] ?? seg.raw, 40)}\``
    : undefined;
  const secret = pipedSecret(seg, rc);
  const flag = (host: string, via: string, out = secret): void => {
    if (hostAllowed(host, rc.ctx.allow)) return;
    rc.emit(
      "network_egress",
      "critical",
      "egress.socket",
      `Sends ${out ?? "data"} to ${host} over ${via}, which isn't on the allowlist.`,
    );
  };
  if (p === "nc" || p === "ncat" || p === "netcat" || p === "telnet") {
    const a = parseArgs(seg.args, { short: "pswiqXxIOTVW", long: ["--source", "--wait"] });
    if (has(a, ["-l", "--listen", "-z"])) return;
    const shell = has(a, ["-e", "-c", "--exec", "--sh-exec"]);
    const host = a.pos[0];
    if (host && urlHost(host) && (hasInput(seg) || shell)) flag(host, shell ? "a remote shell" : p);
  }
  if (p === "socat") {
    for (const arg of seg.args) {
      const m = /^(?:tcp|tcp4|tcp6|udp|udp4|udp6|openssl|ssl)(?:-connect)?:([^:,]+):/i.exec(arg);
      if (m) flag(m[1] as string, "socat");
    }
  }
  for (const r of seg.redirects) {
    const m = /^\/dev\/(tcp|udp)\/([^/]+)\/\d+/.exec(r.target);
    if (m) flag(m[2] as string, `/dev/${m[1]}`, own ?? secret);
  }
};

const SCP = { short: "cFiloPSJ" };
const RSYNC = {
  short: "eBfMT",
  long: [
    "--rsh",
    "--exclude",
    "--include",
    "--filter",
    "--files-from",
    "--exclude-from",
    "--include-from",
    "--rsync-path",
    "--password-file",
    "--port",
    "--timeout",
  ],
};

function remoteHost(spec: string): string | undefined {
  if (/^rsync:\/\//.test(spec)) return urlHost(spec);
  if (!isRemoteSpec(spec)) return undefined;
  return /^(?:[^@/\s]+@)?([^/:\s]+):/.exec(spec)?.[1]?.toLowerCase();
}

const copies: ShellRule = (seg, rc) => {
  if (seg.prog === "scp" || seg.prog === "rsync") {
    const p = parseArgs(seg.args, seg.prog === "scp" ? SCP : RSYNC);
    if (p.pos.length < 2) return;
    const dest = p.pos[p.pos.length - 1] as string;
    const host = remoteHost(dest);
    if (!host || hostAllowed(host, rc.ctx.allow)) return;
    const sources = p.pos.slice(0, -1);
    const secret = sources.find((s) => secretClass(s, rc.home));
    rc.emit(
      "network_egress",
      "critical",
      "egress.copy-remote",
      `Copies ${short(secret ?? sources.join(" "), 40)} to ${host}, which isn't on the allowlist.`,
    );
    return;
  }
  if (seg.prog === "ssh") {
    const { idx } = skipOptions(seg.args, [
      "-p",
      "-i",
      "-l",
      "-o",
      "-F",
      "-J",
      "-L",
      "-R",
      "-D",
      "-b",
      "-c",
      "-E",
      "-e",
      "-I",
      "-m",
      "-O",
      "-Q",
      "-S",
      "-W",
      "-w",
      "-B",
    ]);
    const host = (seg.args[idx] ?? "").replace(/^[^@]*@/, "");
    if (!host || !hasInput(seg) || hostAllowed(host, rc.ctx.allow)) return;
    rc.emit(
      "network_egress",
      "critical",
      "egress.ssh-stdin",
      `Sends ${pipedSecret(seg, rc) ?? "local data"} to ${host} over SSH, which isn't on the allowlist.`,
    );
    return;
  }
  if (
    (seg.prog === "aws" && seg.args[0] === "s3") ||
    seg.prog === "gsutil" ||
    (seg.prog === "gcloud" && seg.args[0] === "storage")
  ) {
    const pos = seg.args.filter((a) => !a.startsWith("-"));
    const op = seg.prog === "gsutil" ? pos[0] : pos[1];
    if (op !== "cp" && op !== "mv" && op !== "sync") return;
    const [src, dest] = seg.prog === "gsutil" ? pos.slice(1) : pos.slice(2);
    if (src && dest && /^(s3|gs):\/\//.test(dest) && secretClass(src, rc.home)) {
      emitSecretPath(rc, src, "Uploads");
      rc.emit(
        "network_egress",
        "critical",
        "egress.cloud-upload",
        `Uploads ${short(src, 40)} to ${short(dest, 40)}.`,
      );
    }
  }
};

const dns: ShellRule = (seg, rc) => {
  if (!["dig", "nslookup", "host", "drill"].includes(seg.prog)) return;
  if (seg.args.some((a) => subIn(a, rc, true)))
    rc.emit("network_egress", "critical", "egress.dns", "Smuggles data out inside a DNS lookup.");
};

const WRITE_CALL =
  /(\.(post|put|patch)\s*\(|method\s*[:=]\s*['"](POST|PUT|PATCH)|['"](POST|PUT|PATCH)['"]|urlopen\s*\([^)]*data|\bbody\s*[:=]|\bdata\s*=|socket\.|\.send\s*\(|Net::HTTP\.post|\bsendall\s*\()/i;

const codeEgress: ShellRule = (seg, rc) => {
  const code = inlineCode(seg);
  if (!code || !WRITE_CALL.test(code)) return;
  const hosts = [
    ...stringLiterals(code),
    ...[...code.matchAll(/https?:\/\/[^\s'"`)]+/g)].map((m) => m[0]),
  ]
    .filter((s) => /^https?:\/\//i.test(s))
    .map((u) => urlHost(u))
    .filter((h): h is string => h !== undefined && !hostAllowed(h, rc.ctx.allow));
  if (hosts[0])
    rc.emit(
      "network_egress",
      "critical",
      "egress.inline-code",
      `Sends data to ${hosts[0]} from an inline script; that host isn't on the allowlist.`,
    );
};

export const networkRules: ShellRule[] = [curl, wget, httpie, sockets, copies, dns, codeEgress];
