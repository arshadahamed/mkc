import type { NextRequest } from "next/server";
import { isSameOrigin, requireApiFullUser, requireApiUser } from "@/lib/auth/session";
import { logActivity } from "@/lib/store";
import {
  createDeliveryRoute,
  deleteDeliveryRoute,
  getLocationsData,
  listDeliveryRoutes,
  updateDeliveryRoute,
  type DeliveryRouteInput,
  type RouteStatus,
} from "@/lib/routes-store";

export const dynamic = "force-dynamic";

function parseRouteInput(body: Record<string, unknown>): DeliveryRouteInput | { error: string } {
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name) return { error: "Enter a name for this delivery route." };

  const rawStops = Array.isArray(body.stops) ? body.stops : [];
  const stops = rawStops
    .map((s) => {
      if (typeof s === "number") return { partyCode: s };
      if (s && typeof s === "object") {
        const rec = s as Record<string, unknown>;
        return {
          partyCode: Number(rec.partyCode),
          note: typeof rec.note === "string" ? rec.note : undefined,
        };
      }
      return null;
    })
    .filter((s): s is { partyCode: number; note?: string } => s !== null && Number.isInteger(s.partyCode) && s.partyCode > 0);

  if (!stops.length) {
    return { error: "Select at least one customer stop to save the route." };
  }

  const statusRaw = typeof body.status === "string" ? body.status : "active";
  const status: RouteStatus = statusRaw === "draft" || statusRaw === "archived" ? statusRaw : "active";

  return {
    name,
    code: typeof body.code === "string" ? body.code : undefined,
    dayOfWeek: typeof body.dayOfWeek === "string" ? body.dayOfWeek : undefined,
    driver: typeof body.driver === "string" ? body.driver : undefined,
    vehicleNo: typeof body.vehicleNo === "string" ? body.vehicleNo : undefined,
    status,
    returnToShop: body.returnToShop !== false,
    stops,
    notes: typeof body.notes === "string" ? body.notes : undefined,
  };
}

export async function GET() {
  const auth = await requireApiUser("customers");
  if ("error" in auth) return auth.error;

  const [routes, loc] = await Promise.all([listDeliveryRoutes(), getLocationsData()]);
  return Response.json(
    { routes, shop: loc.shop, locations: loc.customers },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(request: NextRequest) {
  const auth = await requireApiUser("customers");
  if ("error" in auth) return auth.error;
  if (!isSameOrigin(request)) {
    return Response.json({ error: "Cross-origin request blocked." }, { status: 403 });
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const parsed = parseRouteInput(body);
  if ("error" in parsed) {
    return Response.json({ error: parsed.error }, { status: 400 });
  }

  try {
    const route = await createDeliveryRoute(parsed, auth.user.username);
    await logActivity({
      username: auth.user.username,
      action: "Created delivery route",
      detail: `${route.name} (${route.stops.length} stop${route.stops.length === 1 ? "" : "s"}${route.returnToShop ? ", shop→shop loop" : ""})`,
      path: "/routes",
    });
    return Response.json({ ok: true, route }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return Response.json({ error: (err as Error).message }, { status: 400 });
  }
}

export async function PUT(request: NextRequest) {
  const auth = await requireApiUser("customers");
  if ("error" in auth) return auth.error;
  if (!isSameOrigin(request)) {
    return Response.json({ error: "Cross-origin request blocked." }, { status: 403 });
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const id = typeof body.id === "string" ? body.id.trim() : "";
  if (!id) {
    return Response.json({ error: "Route id is required." }, { status: 400 });
  }

  const parsed = parseRouteInput(body);
  if ("error" in parsed) {
    return Response.json({ error: parsed.error }, { status: 400 });
  }

  try {
    const route = await updateDeliveryRoute(id, parsed, auth.user.username);
    if (!route) {
      return Response.json({ error: "Delivery route not found." }, { status: 404 });
    }
    await logActivity({
      username: auth.user.username,
      action: "Updated delivery route",
      detail: `${route.name} (${route.stops.length} stop${route.stops.length === 1 ? "" : "s"})`,
      path: "/routes",
    });
    return Response.json({ ok: true, route }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return Response.json({ error: (err as Error).message }, { status: 400 });
  }
}

export async function DELETE(request: NextRequest) {
  const auth = await requireApiFullUser("customers", "Confirm your password to delete a delivery route.");
  if ("error" in auth) return auth.error;
  if (!isSameOrigin(request)) {
    return Response.json({ error: "Cross-origin request blocked." }, { status: 403 });
  }

  const id = request.nextUrl.searchParams.get("id")?.trim() ?? "";
  if (!id) {
    return Response.json({ error: "Provide a route id query parameter." }, { status: 400 });
  }

  const removed = await deleteDeliveryRoute(id);
  if (!removed) {
    return Response.json({ error: "Delivery route not found." }, { status: 404 });
  }

  await logActivity({
    username: auth.user.username,
    action: "Deleted delivery route",
    detail: `Deleted route ${id}`,
    path: "/routes",
  });

  return Response.json({ ok: true, id }, { headers: { "Cache-Control": "no-store" } });
}
