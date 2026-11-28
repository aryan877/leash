import { redirectIntoOrg } from "@/lib/server/redirect";

export default async function Home() {
  return redirectIntoOrg();
}
