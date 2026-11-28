import type { Metadata } from "next";
import { GeneralSettings } from "@/components/settings-page";

export const metadata: Metadata = { title: "General · Settings · Leash" };

export default function Page() {
  return <GeneralSettings />;
}
