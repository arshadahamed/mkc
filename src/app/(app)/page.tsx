import { redirect } from "next/navigation";
import { canAccess, requireUser, startPath } from "@/lib/auth/session";
import type { SearchParams } from "@/lib/queries/common";
import { hrefWith } from "@/lib/url";

/**
 * Root landing route (`/`): forwards signed-in users to `/dashboard` (preserving any bookmarked
 * date/ranking query parameters) when they have Dashboard access, or to their configured start screen.
 */
export default async function HomeRedirectPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await requireUser();
  const sp = await searchParams;
  if (canAccess(user, "dashboard")) {
    redirect(hrefWith("/dashboard", sp));
  }
  redirect(await startPath(user));
}
