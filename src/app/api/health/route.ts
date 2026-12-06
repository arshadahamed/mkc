export const dynamic = "force-dynamic";

/**
 * Lightweight, zero-secret readiness endpoint for Windows startup scripts and health checks.
 * Never exposes database credentials, internal paths, or business figures.
 */
export async function GET() {
  return Response.json(
    {
      ok: true,
      status: "ready",
      service: "mkc-back-office",
      timestamp: new Date().toISOString(),
    },
    {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    },
  );
}
