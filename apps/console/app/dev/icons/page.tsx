import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { IconGallery } from "./gallery";

export const metadata: Metadata = { title: "Icons · Leash (dev)" };

/** Dev-only gallery of `@leash/icons`. Not served in production builds. `?zoom` opens the 4× sheet. */
export default async function IconsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (process.env.NODE_ENV === "production") notFound();
  const { zoom } = await searchParams;
  return <IconGallery zoom={zoom !== undefined} />;
}
