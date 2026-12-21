import { APP_VERSION } from "@/lib/version";
import { getSettings } from "@/lib/store";

export const dynamic = "force-dynamic";

/**
 * Lightweight, zero-secret readiness endpoint for Windows startup scripts and health checks.
 * Never exposes database credentials, internal paths, or business figures. The git build id is left out too:
 * this answers anyone on the internet, and an exact commit tells an attacker which source to study.
 */
export async function GET() {
  const settings = await getSettings().catch(() => null);
  const maintenance = Boolean(settings?.maintenance?.mode?.enabled);
  return Response.json(
    {
      ok: true,
      status: maintenance ? "maintenance" : "ready",
      maintenance,
      service: "mkc-back-office",
      version: APP_VERSION.semver,
      timestamp: new Date().toISOString(),
    },
    {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    },
  );
}
