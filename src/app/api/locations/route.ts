import type { NextRequest } from "next/server";
import { revalidatePath } from "next/cache";
import { adminAllowedHere, isSameOrigin, requireApiFullUser, requireApiUser, stepUp403Response } from "@/lib/auth/session";
import { getSettings, logActivity } from "@/lib/store";
import {
  DEFAULT_SHOP_LOCATION,
  deleteCustomerLocation,
  getLocationsData,
  saveShopLocation,
  upsertCustomerLocation,
} from "@/lib/routes-store";
import { isShortGoogleMapsUrl, isValidCoord, parseGoogleMapsInput } from "@/lib/route-geo";

export const dynamic = "force-dynamic";

const ALLOWED_REDIRECT_HOSTS = new Set([
  "maps.app.goo.gl",
  "goo.gl",
  "google.com",
  "www.google.com",
  "maps.google.com",
  "www.google.lk",
  "maps.google.lk",
]);

/**
 * Strictly allowlisted resolver for official Google Maps mobile share short-links
 * (`https://maps.app.goo.gl/...` and `https://goo.gl/maps/...`).
 * Reads ONLY HTTP `Location` headers across Google Maps hosts — never fetches arbitrary URLs.
 */
async function resolveShortGoogleMapsLink(shortUrl: string): Promise<{ lat: number; lng: number; resolvedUrl: string } | null> {
  if (!isShortGoogleMapsUrl(shortUrl)) return null;
  let current = shortUrl.trim();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4500);
  try {
    for (let hop = 0; hop < 4; hop++) {
      const parsedNow = parseGoogleMapsInput(current);
      if (parsedNow) return { ...parsedNow, resolvedUrl: current };

      const u = new URL(current);
      if (u.protocol !== "https:" || !ALLOWED_REDIRECT_HOSTS.has(u.hostname.toLowerCase())) {
        return null;
      }

      const res = await fetch(current, {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: { "user-agent": "Mozilla/5.0 (compatible; MKC-BackOffice/1.0)" },
      });
      const loc = res.headers.get("location");
      if (!loc) return null;
      const nextUrl = new URL(loc, current).toString();
      const parsedNext = parseGoogleMapsInput(nextUrl);
      if (parsedNext) return { ...parsedNext, resolvedUrl: nextUrl };
      current = nextUrl;
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

function resolveCoords(body: Record<string, unknown>): { lat: number; lng: number } | null {
  const lat = Number(body.lat);
  const lng = Number(body.lng);
  if (body.lat !== undefined && body.lat !== "" && body.lng !== undefined && body.lng !== "" && isValidCoord(lat, lng)) {
    return { lat, lng };
  }
  if (typeof body.mapsUrl === "string" && body.mapsUrl.trim()) {
    return parseGoogleMapsInput(body.mapsUrl);
  }
  return null;
}

export async function GET() {
  const auth = await requireApiUser("customers");
  if ("error" in auth) return auth.error;

  const [data, settings] = await Promise.all([getLocationsData(), getSettings()]);
  const shop =
    !data.shop.updatedAt && settings.companyName
      ? {
          ...data.shop,
          name: `${settings.companyName} (Our Shop)`,
          address: settings.business.address || DEFAULT_SHOP_LOCATION.address,
        }
      : data.shop;

  return Response.json(
    { shop, customers: data.customers },
    { headers: { "Cache-Control": "no-store" } },
  );
}

async function handleUpsert(request: NextRequest) {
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

  // Safe short Google Maps link resolver (maps.app.goo.gl / goo.gl/maps)
  if (body.kind === "resolve") {
    const rawUrl = typeof body.mapsUrl === "string" ? body.mapsUrl.trim() : "";
    const direct = parseGoogleMapsInput(rawUrl);
    if (direct) {
      return Response.json({ ok: true, lat: direct.lat, lng: direct.lng, resolvedUrl: rawUrl }, { headers: { "Cache-Control": "no-store" } });
    }
    if (!isShortGoogleMapsUrl(rawUrl)) {
      return Response.json({ error: "Paste a Google Maps share link (maps.app.goo.gl) or full coordinates." }, { status: 400 });
    }
    const resolved = await resolveShortGoogleMapsLink(rawUrl);
    if (!resolved) {
      return Response.json(
        { error: "Could not extract coordinates from that short link. Open it in Google Maps and copy the full address bar URL or tap & hold the pin." },
        { status: 422 },
      );
    }
    return Response.json({ ok: true, ...resolved }, { headers: { "Cache-Control": "no-store" } });
  }

  const coords = resolveCoords(body);
  if (!coords) {
    return Response.json(
      { error: "Provide valid latitude & longitude, or paste a Google Maps link containing coordinates." },
      { status: 400 },
    );
  }

  // Shop HQ Origin/End Pin update (administrators only)
  if (body.kind === "shop") {
    if (auth.user.role !== "admin" || !adminAllowedHere(auth.user)) {
      return Response.json({ error: "Only administrators can change the shop origin location." }, { status: 403 });
    }
    if (auth.user.authLevel !== "full") {
      return stepUp403Response("Confirm your password to change the shop HQ origin location.");
    }
    const name = typeof body.name === "string" && body.name.trim() ? body.name.trim() : DEFAULT_SHOP_LOCATION.name;
    const address = typeof body.address === "string" ? body.address : "";
    const mapsUrl = typeof body.mapsUrl === "string" ? body.mapsUrl : undefined;
    try {
      const shop = await saveShopLocation(
        { name, address, lat: coords.lat, lng: coords.lng, mapsUrl },
        auth.user.username,
      );
      await logActivity({
        username: auth.user.username,
        action: "Updated shop location",
        detail: `${shop.name} (${shop.lat}, ${shop.lng})`,
        path: "/admin/settings?tab=business",
      });
      revalidatePath("/admin/settings");
      revalidatePath("/routes");
      return Response.json({ ok: true, shop }, { headers: { "Cache-Control": "no-store" } });
    } catch (err) {
      return Response.json({ error: (err as Error).message }, { status: 400 });
    }
  }

  // Customer Location Create / Update
  const partyCode = Number(body.partyCode);
  if (!Number.isInteger(partyCode) || partyCode <= 0) {
    return Response.json({ error: "Choose a valid customer." }, { status: 400 });
  }
  const partyName = typeof body.partyName === "string" ? body.partyName.trim() : "";
  if (!partyName) {
    return Response.json({ error: "Customer name is required." }, { status: 400 });
  }

  try {
    const location = await upsertCustomerLocation(
      {
        partyCode,
        partyName,
        town: typeof body.town === "string" ? body.town : undefined,
        address: typeof body.address === "string" ? body.address : undefined,
        lat: coords.lat,
        lng: coords.lng,
        mapsUrl: typeof body.mapsUrl === "string" ? body.mapsUrl : undefined,
        phone: typeof body.phone === "string" ? body.phone : undefined,
        notes: typeof body.notes === "string" ? body.notes : undefined,
      },
      auth.user.username,
    );
    await logActivity({
      username: auth.user.username,
      action: "Saved customer location",
      detail: `${location.partyName} (#${location.partyCode}) at ${location.lat}, ${location.lng}`,
      path: `/customers/${location.partyCode}`,
    });
    return Response.json({ ok: true, location }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return Response.json({ error: (err as Error).message }, { status: 400 });
  }
}

export async function POST(request: NextRequest) {
  return handleUpsert(request);
}

export async function PUT(request: NextRequest) {
  return handleUpsert(request);
}

export async function DELETE(request: NextRequest) {
  const auth = await requireApiFullUser("customers", "Confirm your password to delete a saved customer location.");
  if ("error" in auth) return auth.error;
  if (!isSameOrigin(request)) {
    return Response.json({ error: "Cross-origin request blocked." }, { status: 403 });
  }

  const rawCode = request.nextUrl.searchParams.get("partyCode");
  const partyCode = rawCode ? Number(rawCode) : NaN;
  if (!Number.isInteger(partyCode) || partyCode <= 0) {
    return Response.json({ error: "Provide a valid partyCode query parameter." }, { status: 400 });
  }

  const removed = await deleteCustomerLocation(partyCode);
  if (!removed) {
    return Response.json({ error: "Saved location not found." }, { status: 404 });
  }

  await logActivity({
    username: auth.user.username,
    action: "Deleted customer location",
    detail: `Removed GPS pin for customer #${partyCode}`,
    path: `/customers/${partyCode}`,
  });

  return Response.json({ ok: true, partyCode }, { headers: { "Cache-Control": "no-store" } });
}
