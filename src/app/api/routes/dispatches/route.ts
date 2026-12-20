import type { NextRequest } from "next/server";
import { revalidatePath } from "next/cache";
import { isSameOrigin, requireApiFullUser, requireApiUser } from "@/lib/auth/session";
import { logActivity } from "@/lib/store";
import { getDeliveryRoute } from "@/lib/routes-store";
import { getRouteDispatchManifest } from "@/lib/queries/dispatch";
import { localDay } from "@/lib/format";
import {
  DISPATCH_STATUSES,
  STOP_DELIVERY_STATUSES,
  createDispatch,
  deleteDispatch,
  listDispatches,
  updateDispatchStatus,
  updateDispatchStop,
  type DispatchStatus,
  type RouteDispatchLoadItem,
  type StopDeliveryStatus,
} from "@/lib/dispatch-store";
import { triggerSmsForDispatchOut, triggerSmsForDispatchStop } from "@/lib/sms-service";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const auth = await requireApiUser("customers");
  if ("error" in auth) return auth.error;

  const sp = request.nextUrl.searchParams;
  const routeId = sp.get("routeId")?.trim();
  const reconcileId = sp.get("reconcileId")?.trim();
  const today = localDay();

  if (routeId) {
    const route = await getDeliveryRoute(routeId);
    if (!route) return Response.json({ error: "Delivery route not found." }, { status: 404 });
    const fromIso = sp.get("from") && /^\d{4}-\d{2}-\d{2}$/.test(sp.get("from")!) ? sp.get("from")! : today;
    const toIso = sp.get("to") && /^\d{4}-\d{2}-\d{2}$/.test(sp.get("to")!) ? sp.get("to")! : today;
    const stopCodes = route.stops.map((s) => s.partyCode);
    const manifest = await getRouteDispatchManifest(stopCodes, fromIso, toIso);
    return Response.json({ route, manifest }, { headers: { "Cache-Control": "no-store" } });
  }

  if (reconcileId) {
    const dispatches = await listDispatches();
    const target = dispatches.find((d) => d.id === reconcileId);
    if (!target) return Response.json({ error: "Dispatch run not found." }, { status: 404 });
    const stopCodes = target.stops.map((s) => s.partyCode);
    const toIso = target.dispatchDate > today ? target.dispatchDate : today;
    const manifest = await getRouteDispatchManifest(stopCodes, target.dispatchDate, toIso);
    return Response.json(
      {
        dispatchId: target.id,
        partyFinances: manifest.partyFinances,
        totalReceiptsPosted: manifest.totalReceiptsPosted,
        checkedRange: { from: target.dispatchDate, to: toIso },
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  const dispatches = await listDispatches();
  return Response.json({ dispatches }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: NextRequest) {
  const auth = await requireApiUser("customers");
  if ("error" in auth) return auth.error;
  if (!isSameOrigin(request)) return Response.json({ error: "Cross-origin request blocked." }, { status: 403 });

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  if (body.kind === "stop") {
    const dispatchId = String(body.dispatchId ?? "").trim();
    const partyCode = Number(body.partyCode);
    if (!dispatchId || !Number.isInteger(partyCode) || partyCode <= 0) {
      return Response.json({ error: "Provide valid dispatchId and partyCode." }, { status: 400 });
    }
    const status =
      typeof body.status === "string" && STOP_DELIVERY_STATUSES.includes(body.status as StopDeliveryStatus)
        ? (body.status as StopDeliveryStatus)
        : undefined;
    const updated = await updateDispatchStop(
      dispatchId,
      partyCode,
      {
        status,
        cashCollected: body.cashCollected !== undefined ? Number(body.cashCollected) : undefined,
        chequeCollected: body.chequeCollected !== undefined ? Number(body.chequeCollected) : undefined,
        chequeNote: typeof body.chequeNote === "string" ? body.chequeNote : undefined,
        podNote: typeof body.podNote === "string" ? body.podNote : undefined,
      },
      auth.user.username,
    );
    if (!updated) return Response.json({ error: "Dispatch run or stop not found." }, { status: 404 });
    await logActivity({
      username: auth.user.username,
      action: "Updated delivery stop check-in",
      detail: `${updated.dispatchNo} stop #${partyCode} -> ${status ?? "updated"} (cash Rs ${body.cashCollected ?? 0}, chq Rs ${body.chequeCollected ?? 0})`,
      path: "/routes",
    });
    void triggerSmsForDispatchStop(updated, partyCode, auth.user.username).catch(() => undefined);
    revalidatePath("/routes");
    return Response.json({ ok: true, dispatch: updated }, { headers: { "Cache-Control": "no-store" } });
  }

  if (body.kind === "status") {
    const dispatchId = String(body.dispatchId ?? "").trim();
    const status = String(body.status ?? "") as DispatchStatus;
    if (!dispatchId || !DISPATCH_STATUSES.includes(status)) {
      return Response.json({ error: "Provide valid dispatchId and status." }, { status: 400 });
    }
    const updated = await updateDispatchStatus(dispatchId, status, auth.user.username);
    if (!updated) return Response.json({ error: "Dispatch run not found." }, { status: 404 });
    await logActivity({
      username: auth.user.username,
      action: "Updated dispatch run status",
      detail: `${updated.dispatchNo} (${updated.routeName}) -> ${updated.status}`,
      path: "/routes",
    });
    void triggerSmsForDispatchOut(updated, auth.user.username).catch(() => undefined);
    revalidatePath("/routes");
    return Response.json({ ok: true, dispatch: updated }, { headers: { "Cache-Control": "no-store" } });
  }

  try {
    const dispatch = await createDispatch(
      {
        routeId: String(body.routeId ?? ""),
        routeName: String(body.routeName ?? ""),
        dispatchDate: String(body.dispatchDate ?? localDay()),
        invoiceFrom: String(body.invoiceFrom ?? localDay()),
        invoiceTo: String(body.invoiceTo ?? localDay()),
        driver: typeof body.driver === "string" ? body.driver : undefined,
        vehicleNo: typeof body.vehicleNo === "string" ? body.vehicleNo : undefined,
        stops: Array.isArray(body.stops) ? (body.stops as Parameters<typeof createDispatch>[0]["stops"]) : [],
        loadItems: Array.isArray(body.loadItems) ? (body.loadItems as RouteDispatchLoadItem[]) : [],
        totalInvoiceValue: Number(body.totalInvoiceValue ?? 0),
        notes: typeof body.notes === "string" ? body.notes : undefined,
      },
      auth.user.username,
    );
    await logActivity({
      username: auth.user.username,
      action: "Created delivery dispatch run",
      detail: `${dispatch.dispatchNo} for ${dispatch.routeName} (${dispatch.stops.length} stops, ${dispatch.loadItems.length} SKUs)`,
      path: "/routes",
    });
    revalidatePath("/routes");
    return Response.json({ ok: true, dispatch }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return Response.json({ error: (err as Error).message }, { status: 400 });
  }
}

export async function DELETE(request: NextRequest) {
  const auth = await requireApiFullUser("customers", "Confirm your password to delete a dispatch run.");
  if ("error" in auth) return auth.error;
  if (!isSameOrigin(request)) return Response.json({ error: "Cross-origin request blocked." }, { status: 403 });

  const id = request.nextUrl.searchParams.get("id")?.trim() ?? "";
  if (!id) return Response.json({ error: "Missing dispatch id." }, { status: 400 });
  const removed = await deleteDispatch(id);
  if (!removed) return Response.json({ error: "Dispatch run not found." }, { status: 404 });
  await logActivity({
    username: auth.user.username,
    action: "Deleted delivery dispatch run",
    detail: `Deleted dispatch ${id}`,
    path: "/routes",
  });
  revalidatePath("/routes");
  return Response.json({ ok: true, id }, { headers: { "Cache-Control": "no-store" } });
}
