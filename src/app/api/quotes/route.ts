import type { NextRequest } from "next/server";
import { revalidatePath } from "next/cache";
import { canAccess, isSameOrigin, requireApiFullUser, requireApiUser, type SessionUser } from "@/lib/auth/session";
import { logActivity } from "@/lib/store";
import {
  QUOTE_STATUSES,
  createQuote,
  deleteQuote,
  listQuotes,
  updateQuoteStatus,
  type QuoteLineItem,
  type QuoteStatus,
} from "@/lib/quotes-store";
import { triggerSmsForQuote } from "@/lib/sms-service";

export const dynamic = "force-dynamic";

/** Quotes follow the screens they come from. canAccess already lets administrators in, but still applies this device's screen limits. */
function canQuotes(user: SessionUser) {
  return canAccess(user, "pricelist") || canAccess(user, "customers") || canAccess(user, "sales");
}

export async function GET() {
  const auth = await requireApiUser();
  if ("error" in auth) return auth.error;
  if (!canQuotes(auth.user)) return Response.json({ error: "Access denied." }, { status: 403 });
  const quotes = await listQuotes();
  return Response.json({ quotes }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: NextRequest) {
  const auth = await requireApiUser();
  if ("error" in auth) return auth.error;
  if (!canQuotes(auth.user)) return Response.json({ error: "Access denied." }, { status: 403 });
  if (!isSameOrigin(request)) return Response.json({ error: "Cross-origin request blocked." }, { status: 403 });

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  if (body.kind === "status") {
    const id = String(body.id ?? "").trim();
    const status = String(body.status ?? "") as QuoteStatus;
    if (!id || !QUOTE_STATUSES.includes(status)) {
      return Response.json({ error: "Provide valid quote id and status." }, { status: 400 });
    }
    const updated = await updateQuoteStatus(id, status, auth.user.username);
    if (!updated) return Response.json({ error: "Quotation not found." }, { status: 404 });
    await logActivity({
      username: auth.user.username,
      action: "Updated quotation status",
      detail: `${updated.quoteNo} (${updated.customerName}) -> ${updated.status}`,
      path: "/quotes",
    });
    void triggerSmsForQuote(updated, auth.user.username).catch(() => undefined);
    revalidatePath("/quotes");
    return Response.json({ ok: true, quote: updated }, { headers: { "Cache-Control": "no-store" } });
  }

  try {
    const quote = await createQuote(
      {
        partyCode: body.partyCode ? Number(body.partyCode) : null,
        customerName: String(body.customerName ?? "Walk-in Customer"),
        customerPhone: typeof body.customerPhone === "string" ? body.customerPhone : undefined,
        validUntil: typeof body.validUntil === "string" ? body.validUntil : undefined,
        status: typeof body.status === "string" && QUOTE_STATUSES.includes(body.status as QuoteStatus) ? (body.status as QuoteStatus) : "draft",
        items: Array.isArray(body.items) ? (body.items as QuoteLineItem[]) : [],
        note: typeof body.note === "string" ? body.note : undefined,
      },
      auth.user.username,
    );
    await logActivity({
      username: auth.user.username,
      action: "Created quotation",
      detail: `${quote.quoteNo} for ${quote.customerName} (${quote.items.length} items, Rs ${quote.grandTotal})`,
      path: "/quotes",
    });
    void triggerSmsForQuote(quote, auth.user.username).catch(() => undefined);
    revalidatePath("/quotes");
    return Response.json({ ok: true, quote }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return Response.json({ error: (err as Error).message }, { status: 400 });
  }
}

export async function DELETE(request: NextRequest) {
  const auth = await requireApiFullUser(undefined, "Confirm your password to delete a quotation.");
  if ("error" in auth) return auth.error;
  if (!canQuotes(auth.user)) return Response.json({ error: "Access denied." }, { status: 403 });
  if (!isSameOrigin(request)) return Response.json({ error: "Cross-origin request blocked." }, { status: 403 });

  const id = request.nextUrl.searchParams.get("id")?.trim() ?? "";
  if (!id) return Response.json({ error: "Missing quote id." }, { status: 400 });
  const removed = await deleteQuote(id);
  if (!removed) return Response.json({ error: "Quotation not found." }, { status: 404 });
  await logActivity({
    username: auth.user.username,
    action: "Deleted quotation",
    detail: `Deleted quote ${id}`,
    path: "/quotes",
  });
  revalidatePath("/quotes");
  return Response.json({ ok: true, id }, { headers: { "Cache-Control": "no-store" } });
}
