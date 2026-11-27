import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { NextConfig } from "next";

// The monorepo keeps one .env.local at the root (written by scripts/bootstrap.ts). Read it so the
// console talks to the same gateway, with the same token and approval timeout, as everything else.
const root = resolve(process.cwd(), "../..");
for (const dir of [process.cwd(), root]) {
  const file = resolve(dir, ".env.local");
  if (existsSync(file)) process.loadEnvFile(file);
}

const env = process.env;

const nextConfig: NextConfig = {
  transpilePackages: ["@leash/ui", "@leash/core"],
  turbopack: { root },
  devIndicators: false,
  agentRules: false,
  env: {
    NEXT_PUBLIC_LEASH_GATEWAY_URL:
      env.NEXT_PUBLIC_LEASH_GATEWAY_URL ?? env.LEASH_GATEWAY_URL ?? "http://127.0.0.1:8788",
    NEXT_PUBLIC_LEASH_TOKEN: env.NEXT_PUBLIC_LEASH_TOKEN ?? env.LEASH_TOKEN ?? "",
    NEXT_PUBLIC_LEASH_APPROVAL_TIMEOUT_SECONDS:
      env.NEXT_PUBLIC_LEASH_APPROVAL_TIMEOUT_SECONDS ?? env.LEASH_APPROVAL_TIMEOUT_SECONDS ?? "120",
    NEXT_PUBLIC_LEASH_OPERATOR: env.NEXT_PUBLIC_LEASH_OPERATOR ?? env.LEASH_OPERATOR ?? "",
  },
};

export default nextConfig;
