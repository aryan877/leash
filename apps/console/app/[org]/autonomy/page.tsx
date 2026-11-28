import type { Metadata } from "next";
import { AutonomyPage } from "@/components/autonomy-page";

export const metadata: Metadata = { title: "Autonomy · Leash" };

export default function Page() {
  return <AutonomyPage />;
}
