import { redirectIntoOrg } from "@/lib/server/redirect";

export default async function Page() {
  return redirectIntoOrg("/capabilities");
}
