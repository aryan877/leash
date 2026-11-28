import { redirect } from "next/navigation";

export default async function Settings({ params }: { params: Promise<{ org: string }> }) {
  redirect(`/${(await params).org}/settings/general`);
}
