/**
 * Pure geographic, Google Maps URL parsing/building, and route optimization helpers.
 * Safe for both server and client components (no Node/server-only imports).
 */

export interface GeoPoint {
  lat: number;
  lng: number;
}

export interface NamedGeoPoint extends GeoPoint {
  label?: string;
}

export function isValidCoord(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180 &&
    !(Math.abs(lat) < 0.000001 && Math.abs(lng) < 0.000001)
  );
}

export function roundCoord(n: number): number {
  return Math.round(n * 1_000_000) / 1_000_000;
}

export function formatCoords(lat: number, lng: number): string {
  return `${lat.toFixed(6)}, ${lng.toFixed(6)}`;
}

/** True when `input` is an official Google Maps mobile share short-link (`maps.app.goo.gl` or `goo.gl/maps`). */
export function isShortGoogleMapsUrl(input: string): boolean {
  const raw = input.trim();
  if (!raw || raw.length > 500) return false;
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:") return false;
    const host = u.hostname.toLowerCase();
    if (host === "maps.app.goo.gl" && u.pathname.length > 1) return true;
    if (host === "goo.gl" && u.pathname.toLowerCase().startsWith("/maps/")) return true;
    return false;
  } catch {
    return false;
  }
}

/**
 * Parses latitude & longitude from:
 * - Plain coordinates: "7.4863, 80.3623" or "7.4863 80.3623"
 * - Google Maps place/pin URLs with !3dLAT!4dLNG (exact business pin — highest priority)
 * - Google Maps URLs with @LAT,LNG,17z
 * - Google Maps query URLs: ?q=LAT,LNG, ?query=LAT,LNG, ?ll=LAT,LNG, &destination=LAT,LNG
 * - DMS coordinates: 7°29'10.7"N 80°21'44.3"E
 */
export function parseGoogleMapsInput(input: string): GeoPoint | null {
  const raw = input.trim();
  if (!raw) return null;

  const decoded = (() => {
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  })();

  const tryPair = (latStr: string, lngStr: string): GeoPoint | null => {
    const lat = Number(latStr);
    const lng = Number(lngStr);
    if (!isValidCoord(lat, lng)) return null;
    return { lat: roundCoord(lat), lng: roundCoord(lng) };
  };

  // 1. Exact Google Maps pin parameters (!3dLAT!4dLNG) — more accurate than @viewport center.
  const pinMatch = decoded.match(/!3d(-?\d{1,2}\.\d+)!4d(-?\d{1,3}\.\d+)/);
  if (pinMatch) {
    const p = tryPair(pinMatch[1], pinMatch[2]);
    if (p) return p;
  }

  // 2. Google Maps query params (?q=, ?query=, ?ll=, ?destination=, ?center=)
  const paramMatch = decoded.match(/[?&](?:q|query|ll|destination|center|daddr|saddr)=\s*(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)/i);
  if (paramMatch) {
    const p = tryPair(paramMatch[1], paramMatch[2]);
    if (p) return p;
  }

  // 3. Google Maps @LAT,LNG path segment
  const atMatch = decoded.match(/@(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)/);
  if (atMatch) {
    const p = tryPair(atMatch[1], atMatch[2]);
    if (p) return p;
  }

  // 4. DMS format: 7°29'10.7"N 80°21'44.3"E
  const dmsMatch = decoded.match(
    /(\d{1,2})°\s*(\d{1,2})['′]\s*(\d{1,2}(?:\.\d+)?)["″]?\s*([NS])[\s,]+(\d{1,3})°\s*(\d{1,2})['′]\s*(\d{1,2}(?:\.\d+)?)["″]?\s*([EW])/i,
  );
  if (dmsMatch) {
    const latSign = dmsMatch[4].toUpperCase() === "S" ? -1 : 1;
    const lngSign = dmsMatch[8].toUpperCase() === "W" ? -1 : 1;
    const lat = latSign * (Number(dmsMatch[1]) + Number(dmsMatch[2]) / 60 + Number(dmsMatch[3]) / 3600);
    const lng = lngSign * (Number(dmsMatch[5]) + Number(dmsMatch[6]) / 60 + Number(dmsMatch[7]) / 3600);
    if (isValidCoord(lat, lng)) return { lat: roundCoord(lat), lng: roundCoord(lng) };
  }

  // 5. Plain "lat, lng" or "lat lng"
  const plainMatch = decoded.match(/^(-?\d{1,2}(?:\.\d+)?)\s*[,\s]+\s*(-?\d{1,3}(?:\.\d+)?)$/);
  if (plainMatch) {
    const p = tryPair(plainMatch[1], plainMatch[2]);
    if (p) return p;
  }

  return null;
}

/** Great-circle Haversine distance in kilometres. */
export function haversineKm(a: GeoPoint, b: GeoPoint): number {
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Approximate Sri Lankan road distance (straight-line × 1.28) in km. */
export function roadKm(a: GeoPoint, b: GeoPoint): number {
  return Math.round(haversineKm(a, b) * 1.28 * 10) / 10;
}

export interface RouteMetrics {
  legRoadKm: number[];
  totalRoadKm: number;
  estimatedMinutes: number;
}

/**
 * Calculates leg-by-leg and total estimated driving distance/time for:
 * Shop (Start) -> Stop 1 -> ... -> Stop N -> Shop (End, when returnToShop is true).
 */
export function estimateRouteMetrics(
  shop: GeoPoint,
  stops: GeoPoint[],
  returnToShop = true,
): RouteMetrics {
  if (!stops.length) return { legRoadKm: [], totalRoadKm: 0, estimatedMinutes: 0 };
  const chain: GeoPoint[] = [shop, ...stops, ...(returnToShop ? [shop] : [])];
  const legRoadKm: number[] = [];
  let total = 0;
  for (let i = 0; i < chain.length - 1; i++) {
    const km = roadKm(chain[i], chain[i + 1]);
    legRoadKm.push(km);
    total += km;
  }
  const totalRoadKm = Math.round(total * 10) / 10;
  // Average 40 km/h delivery lorry/van road speed + 12 minutes unloading buffer per customer stop
  const drivingMins = (totalRoadKm / 40) * 60;
  const stopMins = stops.length * 12;
  return {
    legRoadKm,
    totalRoadKm,
    estimatedMinutes: Math.max(1, Math.round(drivingMins + stopMins)),
  };
}

/**
 * Optimizes customer stop order starting from `shop` (and optionally returning to `shop`)
 * using Nearest-Neighbor construction followed by 2-opt local refinement.
 */
export function optimizeStopOrder<T extends GeoPoint>(
  shop: GeoPoint,
  stops: T[],
  returnToShop = true,
): T[] {
  if (stops.length <= 2) return [...stops];

  const remaining = [...stops];
  const ordered: T[] = [];
  let cursor: GeoPoint = shop;

  while (remaining.length > 0) {
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const d = haversineKm(cursor, remaining[i]);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    const [picked] = remaining.splice(bestIdx, 1);
    ordered.push(picked);
    cursor = picked;
  }

  const totalDist = (seq: T[]) => {
    let sum = haversineKm(shop, seq[0]);
    for (let i = 0; i < seq.length - 1; i++) sum += haversineKm(seq[i], seq[i + 1]);
    if (returnToShop) sum += haversineKm(seq[seq.length - 1], shop);
    return sum;
  };

  // 2-opt refinement pass (fast for typical 3–30 stop delivery runs)
  let improved = true;
  let guard = 0;
  while (improved && guard < 80) {
    improved = false;
    guard += 1;
    const base = totalDist(ordered);
    for (let i = 0; i < ordered.length - 1; i++) {
      for (let k = i + 1; k < ordered.length; k++) {
        const candidate = [
          ...ordered.slice(0, i),
          ...ordered.slice(i, k + 1).reverse(),
          ...ordered.slice(k + 1),
        ];
        if (totalDist(candidate) + 0.001 < base) {
          ordered.splice(0, ordered.length, ...candidate);
          improved = true;
          break;
        }
      }
      if (improved) break;
    }
  }

  return ordered;
}

const coordParam = (p: GeoPoint) => `${roundCoord(p.lat)},${roundCoord(p.lng)}`;

/** Opens a single pin in Google Maps. */
export function buildGoogleMapsPinUrl(p: GeoPoint): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(coordParam(p))}`;
}

/** Single-pin Google Maps iframe embed URL (no API key required). */
export function buildGoogleMapsPinEmbedUrl(p: GeoPoint, zoom = 15): string {
  return `https://maps.google.com/maps?q=${encodeURIComponent(coordParam(p))}&z=${zoom}&hl=en&output=embed`;
}

/**
 * Builds the official multi-stop Google Maps turn-by-turn directions URL:
 * Start = Our Shop -> Customer 1 -> Customer 2 -> ... -> End = Our Shop (when returnToShop = true).
 * Uses `api=1` query syntax up to 9 intermediate stops (best mobile navigation compatibility)
 * and `/maps/dir/p0/p1/.../pn` path syntax for 10+ stops.
 */
export function buildGoogleMapsDirectionsUrl(
  shop: GeoPoint,
  stops: GeoPoint[],
  returnToShop = true,
): string {
  if (!stops.length) return buildGoogleMapsPinUrl(shop);

  const origin = coordParam(shop);
  const destination = returnToShop ? coordParam(shop) : coordParam(stops[stops.length - 1]);
  const waypoints = returnToShop ? stops.map(coordParam) : stops.slice(0, -1).map(coordParam);

  if (waypoints.length <= 9) {
    const params = new URLSearchParams({
      api: "1",
      origin,
      destination,
      travelmode: "driving",
    });
    if (waypoints.length > 0) {
      params.set("waypoints", waypoints.join("|"));
    }
    return `https://www.google.com/maps/dir/?${params.toString()}`;
  }

  // 10+ stops: slash-separated multi-stop Google Maps path (supports up to 25 stops)
  const all = [origin, ...stops.map(coordParam), ...(returnToShop ? [origin] : [])];
  return `https://www.google.com/maps/dir/${all.map(encodeURIComponent).join("/")}`;
}

/** Maximum customer stops embedded cleanly inside the classic Google Maps iframe preview. */
export const MAX_EMBED_STOPS = 9;

/**
 * Builds an embeddable Google Maps iframe URL displaying the driving route from
 * Our Shop -> all selected customers -> back to Our Shop (requires zero paid API key).
 * Caps embedded stops at 9 so classic iframe previews stay reliable on long 10–25 stop routes.
 */
export function buildGoogleMapsRouteEmbedUrl(
  shop: GeoPoint,
  stops: GeoPoint[],
  returnToShop = true,
): string {
  if (!stops.length) return buildGoogleMapsPinEmbedUrl(shop, 14);

  const saddr = coordParam(shop);
  const capped = stops.slice(0, MAX_EMBED_STOPS);
  const targets = [...capped.map(coordParam), ...(returnToShop ? [saddr] : [])];
  // Google Maps classic embed format accepts `+to:` chained waypoints in `daddr`
  const daddr = targets.map(encodeURIComponent).join("+to:");
  return `https://maps.google.com/maps?saddr=${encodeURIComponent(saddr)}&daddr=${daddr}&dirflg=d&hl=en&output=embed`;
}

export function formatDuration(mins: number): string {
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}
