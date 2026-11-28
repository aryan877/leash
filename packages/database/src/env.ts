import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

let loaded = false;

/**
 * The monorepo keeps one `.env.local` at the root. Scripts and servers may start from any package,
 * so walk up from the working directory and load the first one found (existing vars win).
 */
export function loadRootEnv() {
  if (loaded) return;
  loaded = true;
  let dir = process.cwd();
  for (let i = 0; i < 6; i++) {
    const file = join(dir, ".env.local");
    if (existsSync(file) && existsSync(join(dir, "turbo.json"))) {
      try {
        process.loadEnvFile(file);
      } catch {
        // Unreadable env file: fall back to the process environment.
      }
      return;
    }
    const up = dirname(dir);
    if (up === dir) return;
    dir = up;
  }
}

export function requireEnv(name: string): string {
  loadRootEnv();
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set. Add it to the root .env.local.`);
  return value;
}
