import { GeistMono } from "geist/font/mono";
import { GeistSans } from "geist/font/sans";
import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { KillBanner } from "@/components/kill-switch";
import { Toaster } from "@/components/toaster";
import { TopBar } from "@/components/top-bar";
import { LeashProvider } from "@/lib/store";
import "./globals.css";

export const metadata: Metadata = {
  title: "Leash",
  description:
    "Every dangerous AI-agent power behind a Flagsmith switch: off by default, granted per task, expiring on its own.",
};

export const viewport: Viewport = {
  themeColor: "#000000",
  colorScheme: "dark",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="en"
      className={`${GeistSans.variable} ${GeistMono.variable} dark`}
      suppressHydrationWarning
    >
      <body className="min-h-dvh">
        <LeashProvider>
          <KillBanner />
          <TopBar />
          {children}
          <Toaster />
        </LeashProvider>
      </body>
    </html>
  );
}
