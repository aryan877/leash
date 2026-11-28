import { redirect } from "next/navigation";

/** v2 URL, kept working. */
export default async function Page({ params }: { params: Promise<{ org: string }> }) {
  redirect(`/${(await params).org}/settings/policies`);
}
