import { requireApiLiveAdmin } from "@/lib/auth/session";
import { getOnlineSnapshot } from "@/lib/presence";

export const dynamic = "force-dynamic";

/**
 * Live online user presence snapshot for the Users & access admin screen.
 * Polled gently (~10s) so administrators see other users come online or go offline without reloading.
 */
export async function GET() {
  const auth = await requireApiLiveAdmin();
  if ("error" in auth) return auth.error;
  return Response.json(
    { now: Date.now(), online: getOnlineSnapshot() },
    { headers: { "Cache-Control": "no-store" } },
  );
}
