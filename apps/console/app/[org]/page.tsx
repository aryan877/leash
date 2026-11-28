import type { Metadata } from "next";
import { Inbox } from "@/components/inbox";

export const metadata: Metadata = { title: "Inbox · Leash" };

export default function Page() {
  return <Inbox />;
}
