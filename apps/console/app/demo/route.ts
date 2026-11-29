import { auth } from "@leash/auth";

/**
 * "Try the demo" on the sign-in page posts here. The server signs in as the demo account
 * (LEASH_DEMO_EMAIL / LEASH_DEMO_PASSWORD, never sent to the browser) and opens LEASH_DEMO_PATH.
 */
export async function POST(request: Request) {
  const email = process.env.LEASH_DEMO_EMAIL;
  const password = process.env.LEASH_DEMO_PASSWORD;
  if (!email || !password) return new Response("Not found", { status: 404 });
  const signedIn = await auth.api.signInEmail({ body: { email, password }, asResponse: true });
  const target = signedIn.ok ? (process.env.LEASH_DEMO_PATH ?? "/") : "/sign-in";
  const headers = new Headers({ location: new URL(target, request.url).pathname });
  for (const cookie of signedIn.headers.getSetCookie()) headers.append("set-cookie", cookie);
  return new Response(null, { status: 303, headers });
}
