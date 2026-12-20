import type { NextRequest } from "next/server";
import { revalidatePath } from "next/cache";
import { isSameOrigin, requireApiFullUser, requireApiUser, stepUp403Response } from "@/lib/auth/session";
import { logActivity } from "@/lib/store";
import {
  CHEQUE_STATUSES,
  FOLLOWUP_OUTCOMES,
  addCollectionFollowUp,
  deleteCollectionFollowUp,
  getChequeTracker,
  getCollectionsCrm,
  saveCustomerPhoneOverride,
  upsertChequeTrack,
  type ChequeStatus,
  type FollowUpOutcome,
} from "@/lib/collections-store";
import { triggerSmsForChequeStatus, triggerSmsForFollowUp } from "@/lib/sms-service";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireApiUser("customers");
  if ("error" in auth) return auth.error;
  const [crm, cheques] = await Promise.all([getCollectionsCrm(), getChequeTracker()]);
  return Response.json({ crm, cheques }, { headers: { "Cache-Control": "no-store" } });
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

  const kind = String(body.kind ?? "");

  if (kind === "followup") {
    const partyCode = Number(body.partyCode);
    const partyName = String(body.partyName ?? "").trim();
    const outcome = String(body.outcome ?? "called") as FollowUpOutcome;
    const note = String(body.note ?? "");
    const promisedAmount = body.promisedAmount !== undefined && body.promisedAmount !== "" && body.promisedAmount !== null ? Number(body.promisedAmount) : null;
    const promisedDate = typeof body.promisedDate === "string" ? body.promisedDate : null;
    const nextFollowUpDate = typeof body.nextFollowUpDate === "string" ? body.nextFollowUpDate : null;

    if (!FOLLOWUP_OUTCOMES.includes(outcome)) {
      return Response.json({ error: "Invalid follow-up outcome." }, { status: 400 });
    }
    try {
      const followUp = await addCollectionFollowUp(
        { partyCode, partyName, outcome, note, promisedAmount, promisedDate, nextFollowUpDate },
        auth.user.username,
      );
      await logActivity({
        username: auth.user.username,
        action: "Logged collection follow-up",
        detail: `${followUp.partyName} (${followUp.outcome})${followUp.promisedAmount ? ` · Promised Rs ${followUp.promisedAmount}` : ""}`,
        path: "/collections",
      });
      void triggerSmsForFollowUp(followUp, auth.user.username).catch(() => undefined);
      revalidatePath("/collections");
      return Response.json({ ok: true, followUp }, { headers: { "Cache-Control": "no-store" } });
    } catch (err) {
      return Response.json({ error: (err as Error).message }, { status: 400 });
    }
  }

  if (kind === "phone") {
    if (auth.user.authLevel !== "full") {
      return stepUp403Response("Confirm your password to modify customer contact details.");
    }
    const partyCode = Number(body.partyCode);
    const phone = String(body.phone ?? "");
    try {
      const saved = await saveCustomerPhoneOverride(partyCode, phone);
      await logActivity({
        username: auth.user.username,
        action: "Updated customer WhatsApp phone",
        detail: `Customer #${partyCode} -> ${saved || "(cleared)"}`,
        path: `/customers/${partyCode}`,
      });
      revalidatePath("/collections");
      return Response.json({ ok: true, partyCode, phone: saved }, { headers: { "Cache-Control": "no-store" } });
    } catch (err) {
      return Response.json({ error: (err as Error).message }, { status: 400 });
    }
  }

  if (kind === "cheque") {
    if (auth.user.authLevel !== "full") {
      return stepUp403Response("Confirm your password to modify cheque payment details.");
    }
    const entryKey = String(body.entryKey ?? "");
    const vchCode = Number(body.vchCode);
    const status = String(body.status ?? "in_hand") as ChequeStatus;
    if (!CHEQUE_STATUSES.includes(status)) {
      return Response.json({ error: "Invalid cheque status." }, { status: 400 });
    }
    try {
      const prevStatus = (await getChequeTracker()).records[entryKey.trim()]?.status ?? null;
      const record = await upsertChequeTrack(
        {
          entryKey,
          vchCode,
          status,
          bankOverride: typeof body.bankOverride === "string" ? body.bankOverride : undefined,
          chequeNoOverride: typeof body.chequeNoOverride === "string" ? body.chequeNoOverride : undefined,
          maturityDateOverride: typeof body.maturityDateOverride === "string" ? body.maturityDateOverride : undefined,
          depositBank: typeof body.depositBank === "string" ? body.depositBank : undefined,
          note: typeof body.note === "string" ? body.note : undefined,
        },
        auth.user.username,
      );
      await logActivity({
        username: auth.user.username,
        action: "Updated cheque register status",
        detail: `${record.entryKey} -> ${record.status}${record.chequeNoOverride ? ` (#${record.chequeNoOverride})` : ""}`,
        path: "/collections?tab=cheques",
      });
      void triggerSmsForChequeStatus(prevStatus, record, auth.user.username).catch(() => undefined);
      revalidatePath("/collections");
      return Response.json({ ok: true, record }, { headers: { "Cache-Control": "no-store" } });
    } catch (err) {
      return Response.json({ error: (err as Error).message }, { status: 400 });
    }
  }

  return Response.json({ error: "Unknown collection action kind." }, { status: 400 });
}

export async function DELETE(request: NextRequest) {
  const auth = await requireApiFullUser("customers", "Confirm your password to delete collection follow-up records.");
  if ("error" in auth) return auth.error;
  if (!isSameOrigin(request)) {
    return Response.json({ error: "Cross-origin request blocked." }, { status: 403 });
  }
  const id = request.nextUrl.searchParams.get("id")?.trim() ?? "";
  if (!id) return Response.json({ error: "Missing follow-up id." }, { status: 400 });

  const removed = await deleteCollectionFollowUp(id);
  if (!removed) return Response.json({ error: "Follow-up not found." }, { status: 404 });

  await logActivity({
    username: auth.user.username,
    action: "Deleted collection follow-up",
    detail: `Removed follow-up ${id}`,
    path: "/collections",
  });
  revalidatePath("/collections");
  return Response.json({ ok: true, id }, { headers: { "Cache-Control": "no-store" } });
}
