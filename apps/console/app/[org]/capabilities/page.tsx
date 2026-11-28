import type { Metadata } from "next";
import { CapabilitiesPage } from "@/components/capabilities-page";

export const metadata: Metadata = { title: "Capabilities · Leash" };

export default function Page() {
  return <CapabilitiesPage />;
}
