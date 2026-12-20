import type { NextRequest } from "next/server";
import { revalidatePath } from "next/cache";
import { adminAllowedHere, isSameOrigin, requireApiFullUser, requireApiUser } from "@/lib/auth/session";
import { logActivity } from "@/lib/store";
import { deleteDayClose, listDayCloses, saveDayClose } from "@/lib/day-close-store";
import { triggerSmsForDayClose } from "@/lib/sms-service";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireApiUser("sales");
  if ("error" in auth) return auth.error;
  const closes = await listDayCloses();
  return Response.json({ closes }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: NextRequest) {
  const auth = await requireApiFullUser("sales", "Confirm your password to save End-of-Day cash reconciliation.");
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

  try {
    const record = await saveDayClose(
      {
        date: String(body.date ?? ""),
        openingFloat: Number(body.openingFloat ?? 0),
        notes: (body.notes && typeof body.notes === "object" ? body.notes : {}) as Record<string, number>,
        coinsAmount: Number(body.coinsAmount ?? 0),
        expectedCash: Number(body.expectedCash ?? 0),
        netSalesSnapshot: Number(body.netSalesSnapshot ?? 0),
        billsSnapshot: Number(body.billsSnapshot ?? 0),
        note: typeof body.note === "string" ? body.note : "",
      },
      auth.user.username,
    );
    await logActivity({
      username: auth.user.username,
      action: "Saved End-of-Day Z-Report",
      detail: `${record.date} · Counted Rs ${record.countedCash} vs Expected Rs ${record.expectedCash} (Var ${record.variance >= 0 ? "+" : ""}${record.variance})`,
      path: `/close-day?day=${record.date}`,
    });
    void triggerSmsForDayClose(record, auth.user.username).catch(() => undefined);
    revalidatePath("/close-day");
    return Response.json({ ok: true, record }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return Response.json({ error: (err as Error).message }, { status: 400 });
  }
}

export async function DELETE(request: NextRequest) {
  const auth = await requireApiFullUser("sales", "Confirm your password to delete End-of-Day close records.");
  if ("error" in auth) return auth.error;
  if (!isSameOrigin(request)) {
    return Response.json({ error: "Cross-origin request blocked." }, { status: 403 });
  }
  if (auth.user.role !== "admin" || !adminAllowedHere(auth.user)) {
    return Response.json({ error: "Only administrators can delete saved day-close sign-offs." }, { status: 403 });
  }
  const day = request.nextUrl.searchParams.get("date")?.trim() ?? "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    return Response.json({ error: "Provide a valid date query parameter (YYYY-MM-DD)." }, { status: 400 });
  }
  const removed = await deleteDayClose(day);
  if (!removed) return Response.json({ error: "Saved close record not found." }, { status: 404 });
  await logActivity({
    username: auth.user.username,
    action: "Deleted End-of-Day Z-Report",
    detail: `Removed close sign-off for ${day}`,
    path: "/close-day",
  });
  revalidatePath("/close-day");
  return Response.json({ ok: true, date: day }, { headers: { "Cache-Control": "no-store" } });
}
