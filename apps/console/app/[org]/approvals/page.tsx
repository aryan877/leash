import { redirect } from "next/navigation";

/** v2 link (and approval emails): the Inbox focuses the request. */
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ org: string }>;
  searchParams: Promise<{ approval?: string }>;
}) {
  const { org } = await params;
  const { approval } = await searchParams;
  redirect(`/${org}${approval ? `?approval=${encodeURIComponent(approval)}` : ""}`);
}
