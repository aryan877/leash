import type { Metadata } from "next";
import { AuditPage } from "@/components/audit-page";

export const metadata: Metadata = { title: "Audit · Settings · Leash" };

export default function Page() {
  return <AuditPage />;
}
