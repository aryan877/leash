import type { Metadata } from "next";
import { CapabilitiesPage } from "@/components/capabilities-page";

export const metadata: Metadata = { title: "Rules · Leash" };

export default function Page() {
  return <CapabilitiesPage />;
}
