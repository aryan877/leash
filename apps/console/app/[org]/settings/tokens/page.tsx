import type { Metadata } from "next";
import { TokensPage } from "@/components/tokens-page";

export const metadata: Metadata = { title: "Agent tokens · Settings · Leash" };

export default function Page() {
  return <TokensPage />;
}
