import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { adminAllowedHere, canAccess, clientIp, figuresHidden, isSameOrigin, requireApiUser, stepUp403Response } from "@/lib/auth/session";
import { logActivity } from "@/lib/store";
import { getPriceLevels } from "@/lib/price-levels";
import { redactEventForViewer, sanitizeWatchlistForViewer } from "@/lib/price-monitor-core";
import {
  getMonitorStatus,
  getUnifiedProductPriceTimeline,
  listMasterPriceEvents,
  removeWatchlistItem,
  savePriceEventNote,
  scanPriceChanges,
  upsertWatchlistItem,
} from "@/lib/price-monitor";
import { searchItemsForWatchlist } from "@/lib/queries/price-monitor";

export const dynamic = "force-dynamic";

function canUsePriceMonitor(user: Parameters<typeof canAccess>[0]): boolean {
  return canAccess(user, "pricelist") || canAccess(user, "items");
}

export async function GET(request: NextRequest) {
  const auth = await requireApiUser();
  if ("error" in auth) return auth.error;
  const user = auth.user;
  if (!canUsePriceMonitor(user)) {
    return NextResponse.json({ error: "You don't have access to Price monitor." }, { status: 403 });
  }

  const sp = request.nextUrl.searchParams;
  const canSeeCost = user.role === "admin" && user.authLevel === "full";

  // 1) Autocomplete search for adding items to the watchlist
  const search = sp.get("search")?.trim();
  if (search !== undefined && search !== null && sp.has("search")) {
    const items = await searchItemsForWatchlist(search);
    return NextResponse.json(
      { items: figuresHidden(user) ? items.map((i) => ({ ...i, salePrice: 0, wholesalePrice: 0 })) : items },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  // 2) Full price & cost evolution timeline for a single product (modal chart)
  if (sp.has("code")) {
    if (figuresHidden(user)) {
      return NextResponse.json(
        { error: "Figures are hidden on this device. Show them with your password first." },
        { status: 423, headers: { "Cache-Control": "no-store" } },
      );
    }
    const code = Number(sp.get("code"));
    if (!Number.isInteger(code) || code <= 0) {
      return NextResponse.json({ error: "Invalid product code." }, { status: 400 });
    }
    const [timeline, levels] = await Promise.all([getUnifiedProductPriceTimeline(code, canSeeCost), getPriceLevels()]);
    if (!timeline) {
      return NextResponse.json({ error: "Product not found in BUSY." }, { status: 404 });
    }
    return NextResponse.json(
      {
        canSeeCost,
        labels: {
          list: levels.list.label,
          counter: levels.counter.label,
          loose: levels.loose.label,
          purchase: levels.purchase.label,
        },
        timeline,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  // 3) Monitor status + recent summary
  const [status, recent] = await Promise.all([
    getMonitorStatus(),
    listMasterPriceEvents({ includeCost: canSeeCost, pageSize: 20 }),
  ]);
  return NextResponse.json(
    {
      canSeeCost,
      status,
      recentCount: recent.total,
      last30DaysCount: recent.last30DaysCount,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(request: NextRequest) {
  if (!isSameOrigin(request)) {
    return NextResponse.json({ error: "Cross-origin requests are not allowed." }, { status: 403 });
  }
  const auth = await requireApiUser();
  if ("error" in auth) return auth.error;
  const user = auth.user;
  if (!canUsePriceMonitor(user)) {
    return NextResponse.json({ error: "You don't have access to Price monitor." }, { status: 403 });
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const action = typeof body.action === "string" ? body.action : "";
  const isAdmin = user.role === "admin";
  const canSeeCost = isAdmin && user.authLevel === "full";
  const ip = await clientIp();

  if (action === "scan") {
    try {
      const result = await scanPriceChanges({
        trigger: "manual",
        by: user.username,
        ip,
        device: user.device?.label,
        deviceId: user.device?.id,
      });
      const visibleNew = canSeeCost
        ? result.newEvents
        : result.newEvents.map(redactEventForViewer).filter((e) => e !== null);
      return NextResponse.json(
        {
          ok: true,
          baselineInitialized: result.baselineInitialized,
          trackedItemsCount: result.trackedItemsCount,
          changesDetected: visibleNew.length,
          newItemsCount: result.newItemsCount,
          durationMs: result.durationMs,
          scannedAt: result.scannedAt,
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    } catch {
      return NextResponse.json(
        { error: "Could not scan BUSY prices right now. Check the database connection." },
        { status: 500 },
      );
    }
  }

  if (action === "watch") {
    const code = Number(body.code);
    if (!Number.isInteger(code) || code <= 0) {
      return NextResponse.json({ error: "Please choose a valid product." }, { status: 400 });
    }
    if (isAdmin && !canSeeCost && (body.minMarginPct !== undefined || body.maxCost !== undefined)) {
      return stepUp403Response("Confirm your password to modify cost or margin alert thresholds.");
    }
    // Non-admins and un-elevated Quick PIN sessions pass `undefined` so existing admin-configured cost/margin thresholds are preserved.
    const minMarginPct = !canSeeCost
      ? undefined
      : body.minMarginPct !== null && body.minMarginPct !== undefined && body.minMarginPct !== ""
        ? Number(body.minMarginPct)
        : null;
    const maxCost = !canSeeCost
      ? undefined
      : body.maxCost !== null && body.maxCost !== undefined && body.maxCost !== ""
        ? Number(body.maxCost)
        : null;
    const note = typeof body.note === "string" ? body.note : undefined;

    const entry = await upsertWatchlistItem({
      code,
      addedBy: user.username,
      minMarginPct: minMarginPct === undefined ? undefined : minMarginPct !== null && Number.isFinite(minMarginPct) ? minMarginPct : null,
      maxCost: maxCost === undefined ? undefined : maxCost !== null && Number.isFinite(maxCost) ? maxCost : null,
      note,
    });
    await logActivity({
      username: user.username,
      action: "Pinned item to price watchlist",
      detail: `Item #${code}${note?.trim() ? ` (${note.trim().slice(0, 60)})` : ""}`,
      device: user.device?.label,
      deviceId: user.device?.id,
      ip,
    }).catch(() => undefined);

    return NextResponse.json(
      { ok: true, entry: canSeeCost ? entry : sanitizeWatchlistForViewer(entry) },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  if (action === "unwatch") {
    const code = Number(body.code);
    if (!Number.isInteger(code) || code <= 0) {
      return NextResponse.json({ error: "Invalid product code." }, { status: 400 });
    }
    const removed = await removeWatchlistItem(code);
    if (removed) {
      await logActivity({
        username: user.username,
        action: "Removed item from price watchlist",
        detail: `Item #${code}`,
        device: user.device?.label,
        deviceId: user.device?.id,
        ip,
      }).catch(() => undefined);
    }
    return NextResponse.json({ ok: true, removed }, { headers: { "Cache-Control": "no-store" } });
  }

  if (action === "note") {
    if (!isAdmin || !adminAllowedHere(user)) {
      return NextResponse.json({ error: "Only administrators can save price change notes." }, { status: 403 });
    }
    if (!canSeeCost) {
      return stepUp403Response("Confirm your password to save price change notes.");
    }
    const eventId = typeof body.eventId === "string" ? body.eventId.trim() : "";
    const note = typeof body.note === "string" ? body.note : "";
    if (!eventId) {
      return NextResponse.json({ error: "Missing event id." }, { status: 400 });
    }
    const updated = await savePriceEventNote(eventId, note, user.username);
    if (!updated) {
      return NextResponse.json({ error: "Price change event not found." }, { status: 404 });
    }
    await logActivity({
      username: user.username,
      action: "Updated price change note",
      detail: `${updated.name}${updated.note ? `: ${updated.note.slice(0, 80)}` : " (cleared)"}`,
      device: user.device?.label,
      deviceId: user.device?.id,
      ip,
    }).catch(() => undefined);
    return NextResponse.json({ ok: true, event: updated }, { headers: { "Cache-Control": "no-store" } });
  }

  return NextResponse.json({ error: "Unknown action." }, { status: 400 });
}
