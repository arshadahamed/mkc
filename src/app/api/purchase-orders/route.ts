import type { NextRequest } from "next/server";
import { revalidatePath } from "next/cache";
import { canAccess, isSameOrigin, requireApiFullUser, requireApiUser, type SessionUser } from "@/lib/auth/session";
import { logActivity } from "@/lib/store";
import {
  PO_STATUSES,
  createPurchaseOrder,
  deletePurchaseOrder,
  listPurchaseOrders,
  listSupplierContacts,
  updatePurchaseOrderStatus,
  upsertSupplierContact,
  type PoStatus,
  type PurchaseOrderLine,
} from "@/lib/procurement-store";
import { triggerSmsForPurchaseOrder } from "@/lib/sms-service";

export const dynamic = "force-dynamic";

/** Suppliers & purchase orders follow the screens they come from. canAccess already lets administrators in, but still applies this device's screen limits. */
function canSuppliers(user: SessionUser) {
  return canAccess(user, "vouchers") || canAccess(user, "items") || canAccess(user, "accounts");
}

export async function GET() {
  const auth = await requireApiUser();
  if ("error" in auth) return auth.error;
  if (!canSuppliers(auth.user)) return Response.json({ error: "Access denied." }, { status: 403 });
  const [orders, contacts] = await Promise.all([listPurchaseOrders(), listSupplierContacts()]);
  return Response.json({ orders, contacts }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: NextRequest) {
  const auth = await requireApiUser();
  if ("error" in auth) return auth.error;
  if (!canSuppliers(auth.user)) return Response.json({ error: "Access denied." }, { status: 403 });
  if (!isSameOrigin(request)) return Response.json({ error: "Cross-origin request blocked." }, { status: 403 });

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  if (body.kind === "contact") {
    try {
      const contact = await upsertSupplierContact(
        {
          supplierCode: Number(body.supplierCode),
          supplierName: String(body.supplierName ?? ""),
          repName: typeof body.repName === "string" ? body.repName : undefined,
          phone: typeof body.phone === "string" ? body.phone : undefined,
          email: typeof body.email === "string" ? body.email : undefined,
          leadTimeDays: body.leadTimeDays !== "" && body.leadTimeDays !== undefined && body.leadTimeDays !== null ? Number(body.leadTimeDays) : null,
          paymentTerms: typeof body.paymentTerms === "string" ? body.paymentTerms : undefined,
          note: typeof body.note === "string" ? body.note : undefined,
        },
        auth.user.username,
      );
      await logActivity({
        username: auth.user.username,
        action: "Saved supplier contact",
        detail: `${contact.supplierName} (${contact.repName || "rep"}, ${contact.phone || "no phone"})`,
        path: `/suppliers/${contact.supplierCode}`,
      });
      revalidatePath("/suppliers");
      revalidatePath(`/suppliers/${contact.supplierCode}`);
      revalidatePath("/suppliers/reorder");
      return Response.json({ ok: true, contact }, { headers: { "Cache-Control": "no-store" } });
    } catch (err) {
      return Response.json({ error: (err as Error).message }, { status: 400 });
    }
  }

  if (body.kind === "status") {
    const id = String(body.id ?? "").trim();
    const status = String(body.status ?? "") as PoStatus;
    if (!id || !PO_STATUSES.includes(status)) {
      return Response.json({ error: "Provide valid PO id and status." }, { status: 400 });
    }
    const updated = await updatePurchaseOrderStatus(id, status, auth.user.username);
    if (!updated) return Response.json({ error: "Purchase order not found." }, { status: 404 });
    await logActivity({
      username: auth.user.username,
      action: "Updated purchase order status",
      detail: `${updated.poNo} (${updated.supplierName}) -> ${updated.status}`,
      path: "/suppliers/reorder",
    });
    void triggerSmsForPurchaseOrder(updated, auth.user.username).catch(() => undefined);
    revalidatePath("/suppliers");
    revalidatePath("/suppliers/reorder");
    return Response.json({ ok: true, order: updated }, { headers: { "Cache-Control": "no-store" } });
  }

  try {
    const order = await createPurchaseOrder(
      {
        supplierCode: Number(body.supplierCode ?? 0),
        supplierName: String(body.supplierName ?? "Supplier"),
        supplierPhone: typeof body.supplierPhone === "string" ? body.supplierPhone : undefined,
        repName: typeof body.repName === "string" ? body.repName : undefined,
        expectedDate: typeof body.expectedDate === "string" ? body.expectedDate : undefined,
        status: typeof body.status === "string" && PO_STATUSES.includes(body.status as PoStatus) ? (body.status as PoStatus) : "draft",
        items: Array.isArray(body.items) ? (body.items as PurchaseOrderLine[]) : [],
        note: typeof body.note === "string" ? body.note : undefined,
      },
      auth.user.username,
    );
    await logActivity({
      username: auth.user.username,
      action: "Created purchase order",
      detail: `${order.poNo} for ${order.supplierName} (${order.items.length} items, est Rs ${order.totalEst})`,
      path: "/suppliers/reorder",
    });
    void triggerSmsForPurchaseOrder(order, auth.user.username).catch(() => undefined);
    revalidatePath("/suppliers");
    revalidatePath("/suppliers/reorder");
    return Response.json({ ok: true, order }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return Response.json({ error: (err as Error).message }, { status: 400 });
  }
}

export async function DELETE(request: NextRequest) {
  const auth = await requireApiFullUser(undefined, "Confirm your password to delete a purchase order.");
  if ("error" in auth) return auth.error;
  if (!canSuppliers(auth.user)) return Response.json({ error: "Access denied." }, { status: 403 });
  if (!isSameOrigin(request)) return Response.json({ error: "Cross-origin request blocked." }, { status: 403 });

  const id = request.nextUrl.searchParams.get("id")?.trim() ?? "";
  if (!id) return Response.json({ error: "Missing PO id." }, { status: 400 });
  const removed = await deletePurchaseOrder(id);
  if (!removed) return Response.json({ error: "Purchase order not found." }, { status: 404 });
  await logActivity({
    username: auth.user.username,
    action: "Deleted purchase order",
    detail: `Deleted PO ${id}`,
    path: "/suppliers/reorder",
  });
  revalidatePath("/suppliers");
  revalidatePath("/suppliers/reorder");
  return Response.json({ ok: true, id }, { headers: { "Cache-Control": "no-store" } });
}
