import type { Metadata } from "next";
import { AuditPage } from "@/components/audit-page";

export const metadata: Metadata = { title: "Audit · Leash" };

export default function Page() {
  return <AuditPage />;
}
