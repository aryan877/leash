import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { NextConfig } from "next";

// The monorepo keeps one .env.local at the root (scripts/bootstrap.ts writes it; docs/PLATFORM.md
// lists the platform keys). Load it so server code sees LEASH_DATABASE_URL, secrets and the gateway.
const root = resolve(process.cwd(), "../..");
for (const dir of [process.cwd(), root]) {
  const file = resolve(dir, ".env.local");
  if (existsSync(file)) process.loadEnvFile(file);
}

const env = process.env;
const direct = env.NEXT_PUBLIC_LEASH_DIRECT === "1";

const nextConfig: NextConfig = {
  transpilePackages: ["@leash/ui", "@leash/core", "@leash/auth", "@leash/database", "@leash/email"],
  serverExternalPackages: ["postgres", "nodemailer"],
  turbopack: { root },
  devIndicators: false,
  agentRules: false,
  env: {
    NEXT_PUBLIC_LEASH_DIRECT: direct ? "1" : "",
    NEXT_PUBLIC_LEASH_GATEWAY_URL:
      env.NEXT_PUBLIC_LEASH_GATEWAY_URL ?? env.LEASH_GATEWAY_URL ?? "http://127.0.0.1:8788",
    // The shared v1 token reaches the browser only in the explicit DIRECT fallback.
    NEXT_PUBLIC_LEASH_TOKEN: direct ? (env.NEXT_PUBLIC_LEASH_TOKEN ?? env.LEASH_TOKEN ?? "") : "",
    NEXT_PUBLIC_LEASH_APPROVAL_TIMEOUT_SECONDS:
      env.NEXT_PUBLIC_LEASH_APPROVAL_TIMEOUT_SECONDS ?? env.LEASH_APPROVAL_TIMEOUT_SECONDS ?? "120",
  },
};

export default nextConfig;
