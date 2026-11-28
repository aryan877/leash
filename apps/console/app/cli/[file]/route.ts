import { createReadStream, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { Readable } from "node:stream";

/**
 * GET /cli/<file>: the standalone leash binaries and their manifest, for /install.sh. They're
 * built into <repo>/dist/cli by `bun run build:cli` (scripts/build-cli.ts); 404 until then.
 */

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ file: string }> };

// Same root as next.config.ts: the console runs from apps/console.
const DIST = resolve(process.cwd(), "../..", "dist", "cli");
const FILES = /^(leash-(darwin|linux)-(arm64|x64)|manifest\.json)$/;

export async function GET(_request: Request, ctx: Context) {
  const { file } = await ctx.params;
  if (!FILES.test(file)) {
    return Response.json({ error: `There is no CLI file called ${file}.` }, { status: 404 });
  }
  const path = join(DIST, file);
  const stat = statSync(path, { throwIfNoEntry: false });
  if (!stat?.isFile()) {
    return Response.json(
      { error: `${file} hasn't been built. Run \`bun run build:cli\` in the Leash repo.` },
      { status: 404 },
    );
  }
  const manifest = file === "manifest.json";
  const body = Readable.toWeb(createReadStream(path)) as unknown as ReadableStream<Uint8Array>;
  return new Response(body, {
    headers: {
      "content-type": manifest ? "application/json" : "application/octet-stream",
      "content-length": String(stat.size),
      "cache-control": "no-store",
      ...(manifest ? {} : { "content-disposition": `attachment; filename="${file}"` }),
    },
  });
}
