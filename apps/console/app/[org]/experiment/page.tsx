import type { Metadata } from "next";
import { AutonomyPage } from "@/components/autonomy-page";

export const metadata: Metadata = { title: "Experiment · Leash" };

export default function Page() {
  return <AutonomyPage />;
}
