import type { Metadata } from "next";
import { MembersPage } from "@/components/members-page";

export const metadata: Metadata = { title: "Members · Settings · Leash" };

export default function Page() {
  return <MembersPage />;
}
