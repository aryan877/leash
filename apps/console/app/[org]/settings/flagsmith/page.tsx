import type { Metadata } from "next";
import { FlagsmithSettings } from "@/components/settings-page";

export const metadata: Metadata = { title: "Flagsmith · Settings · Leash" };

export default function Page() {
  return <FlagsmithSettings />;
}
