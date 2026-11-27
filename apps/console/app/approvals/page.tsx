import type { Metadata } from "next";
import { ApprovalsPage } from "@/components/approvals-page";

export const metadata: Metadata = { title: "Approvals · Leash" };

export default function Page() {
  return <ApprovalsPage />;
}
