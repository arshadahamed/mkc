import "server-only";
import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { isValidCoord, roundCoord } from "@/lib/route-geo";
import { activeSandboxDataDir } from "@/lib/demo-context";

/**
 * JSON file storage for Customer GPS Locations & Delivery Routes.
 * Kept strictly inside `data/` (never modifies BUSY SQL Server).
 * Uses atomic temp-file swap + serial write queue just like `src/lib/store.ts`.
 */

export interface ShopLocationConfig {
  name: string;
  address: string;
  lat: number;
  lng: number;
  mapsUrl?: string;
  updatedAt: string;
  updatedBy: string;
}

export interface CustomerLocation {
  partyCode: number;
  partyName: string;
  town?: string;
  address?: string;
  lat: number;
  lng: number;
  mapsUrl?: string;
  phone?: string;
  notes?: string;
  updatedAt: string;
  updatedBy: string;
}

export interface LocationsStoreData {
  shop: ShopLocationConfig;
  customers: CustomerLocation[];
}

export type RouteStatus = "active" | "draft" | "archived";

export interface RouteStop {
  partyCode: number;
  order: number;
  note?: string;
}

export interface DeliveryRoute {
  id: string;
  name: string;
  code?: string;
  dayOfWeek?: string;
  driver?: string;
  vehicleNo?: string;
  status: RouteStatus;
  /** Always start at our shop and end back at our shop (default: true). */
  returnToShop: boolean;
  stops: RouteStop[];
  notes?: string;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  updatedBy: string;
}

async function dataDir() {
  return activeSandboxDataDir();
}

async function locationsFile() {
  return path.join(await dataDir(), "customer-locations.json");
}

async function routesFile() {
  return path.join(await dataDir(), "delivery-routes.json");
}

// Default Shop HQ pin (M.K.C. Trade Center, No. 69, Kurunegala Road, Galgamuwa — editable anytime from Routes).
export const DEFAULT_SHOP_LOCATION: ShopLocationConfig = {
  name: "M.K.C. Trade Center (Our Shop)",
  address: "No. 69, Kurunegala Road, Galgamuwa",
  lat: 7.991188,
  lng: 80.268813,
  updatedAt: "",
  updatedBy: "system",
};

let writeChain: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const next = writeChain.then(fn, fn);
  writeChain = next.catch(() => undefined);
  return next;
}

async function renameSafe(src: string, dest: string) {
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      await fs.rename(src, dest);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if ((code === "EPERM" || code === "EBUSY" || code === "EACCES") && attempt < 3) {
        await new Promise((r) => setTimeout(r, 30 * (attempt + 1)));
        continue;
      }
      await fs.rm(src, { force: true }).catch(() => undefined);
      throw err;
    }
  }
}

async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    const text = await fs.readFile(file, "utf8");
    if (!text.trim()) return structuredClone(fallback);
    return JSON.parse(text) as T;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return structuredClone(fallback);
    throw err;
  }
}

async function writeJson(file: string, data: unknown) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(data, null, 2), "utf8");
  await renameSafe(tmp, file);
}

// ---------- Customer Locations & Shop Origin CRUD ----------

function normalizeLocationsData(raw: Partial<LocationsStoreData>): LocationsStoreData {
  const rawShop = raw.shop;
  const shop: ShopLocationConfig =
    rawShop && isValidCoord(Number(rawShop.lat), Number(rawShop.lng))
      ? {
          name: String(rawShop.name || DEFAULT_SHOP_LOCATION.name).trim().slice(0, 100),
          address: String(rawShop.address || "").trim().slice(0, 200),
          lat: roundCoord(Number(rawShop.lat)),
          lng: roundCoord(Number(rawShop.lng)),
          mapsUrl: rawShop.mapsUrl ? String(rawShop.mapsUrl).trim().slice(0, 500) : undefined,
          updatedAt: String(rawShop.updatedAt || ""),
          updatedBy: String(rawShop.updatedBy || "system"),
        }
      : { ...DEFAULT_SHOP_LOCATION };

  const customers: CustomerLocation[] = Array.isArray(raw.customers)
    ? raw.customers
        .filter((c) => c && Number.isInteger(Number(c.partyCode)) && isValidCoord(Number(c.lat), Number(c.lng)))
        .map((c) => ({
          partyCode: Number(c.partyCode),
          partyName: String(c.partyName || `Customer #${c.partyCode}`).trim().slice(0, 140),
          town: c.town ? String(c.town).trim().slice(0, 100) : undefined,
          address: c.address ? String(c.address).trim().slice(0, 220) : undefined,
          lat: roundCoord(Number(c.lat)),
          lng: roundCoord(Number(c.lng)),
          mapsUrl: c.mapsUrl ? String(c.mapsUrl).trim().slice(0, 500) : undefined,
          phone: c.phone ? String(c.phone).trim().slice(0, 40) : undefined,
          notes: c.notes ? String(c.notes).trim().slice(0, 300) : undefined,
          updatedAt: String(c.updatedAt || ""),
          updatedBy: String(c.updatedBy || "system"),
        }))
        .sort((a, b) => a.partyName.localeCompare(b.partyName))
    : [];

  return { shop, customers };
}

export async function getLocationsData(): Promise<LocationsStoreData> {
  const raw = await readJson<Partial<LocationsStoreData>>(await locationsFile(), {});
  return normalizeLocationsData(raw);
}

export async function getCustomerLocation(partyCode: number): Promise<CustomerLocation | null> {
  const data = await getLocationsData();
  return data.customers.find((c) => c.partyCode === partyCode) ?? null;
}

export async function saveShopLocation(
  input: { name: string; address?: string; lat: number; lng: number; mapsUrl?: string },
  by: string,
): Promise<ShopLocationConfig> {
  if (!isValidCoord(input.lat, input.lng)) {
    throw new Error("Enter valid latitude (-90 to 90) and longitude (-180 to 180) coordinates.");
  }
  return serial(async () => {
    const data = await getLocationsData();
    const shop: ShopLocationConfig = {
      name: input.name.trim().slice(0, 100) || DEFAULT_SHOP_LOCATION.name,
      address: (input.address ?? "").trim().slice(0, 200),
      lat: roundCoord(input.lat),
      lng: roundCoord(input.lng),
      mapsUrl: input.mapsUrl?.trim() ? input.mapsUrl.trim().slice(0, 500) : undefined,
      updatedAt: new Date().toISOString(),
      updatedBy: by,
    };
    await writeJson(await locationsFile(), { ...data, shop });
    return shop;
  });
}

export async function upsertCustomerLocation(
  input: {
    partyCode: number;
    partyName: string;
    town?: string;
    address?: string;
    lat: number;
    lng: number;
    mapsUrl?: string;
    phone?: string;
    notes?: string;
  },
  by: string,
): Promise<CustomerLocation> {
  if (!Number.isInteger(input.partyCode) || input.partyCode <= 0) {
    throw new Error("Choose a valid customer.");
  }
  if (!isValidCoord(input.lat, input.lng)) {
    throw new Error("Enter valid latitude and longitude coordinates.");
  }
  return serial(async () => {
    const data = await getLocationsData();
    const entry: CustomerLocation = {
      partyCode: input.partyCode,
      partyName: input.partyName.trim().slice(0, 140) || `Customer #${input.partyCode}`,
      town: input.town?.trim() ? input.town.trim().slice(0, 100) : undefined,
      address: input.address?.trim() ? input.address.trim().slice(0, 220) : undefined,
      lat: roundCoord(input.lat),
      lng: roundCoord(input.lng),
      mapsUrl: input.mapsUrl?.trim() ? input.mapsUrl.trim().slice(0, 500) : undefined,
      phone: input.phone?.trim() ? input.phone.trim().slice(0, 40) : undefined,
      notes: input.notes?.trim() ? input.notes.trim().slice(0, 300) : undefined,
      updatedAt: new Date().toISOString(),
      updatedBy: by,
    };
    const next = data.customers.filter((c) => c.partyCode !== input.partyCode);
    next.push(entry);
    next.sort((a, b) => a.partyName.localeCompare(b.partyName));
    await writeJson(await locationsFile(), { ...data, customers: next });
    return entry;
  });
}

export async function deleteCustomerLocation(partyCode: number): Promise<boolean> {
  return serial(async () => {
    const data = await getLocationsData();
    const next = data.customers.filter((c) => c.partyCode !== partyCode);
    if (next.length === data.customers.length) return false;
    await writeJson(await locationsFile(), { ...data, customers: next });
    return true;
  });
}

// ---------- Delivery Routes CRUD ----------

function normalizeStops(rawStops: unknown): RouteStop[] {
  if (!Array.isArray(rawStops)) return [];
  const seen = new Set<number>();
  const out: RouteStop[] = [];
  for (const s of rawStops) {
    if (!s || typeof s !== "object") continue;
    const rec = s as Record<string, unknown>;
    const partyCode = Number(rec.partyCode);
    if (!Number.isInteger(partyCode) || partyCode <= 0 || seen.has(partyCode)) continue;
    seen.add(partyCode);
    out.push({
      partyCode,
      order: out.length + 1,
      note: typeof rec.note === "string" && rec.note.trim() ? rec.note.trim().slice(0, 200) : undefined,
    });
  }
  return out.slice(0, 40);
}

function normalizeRoute(r: Partial<DeliveryRoute>): DeliveryRoute | null {
  if (!r.id || !r.name) return null;
  const status: RouteStatus = r.status === "draft" || r.status === "archived" ? r.status : "active";
  return {
    id: String(r.id).slice(0, 64),
    name: String(r.name).trim().slice(0, 120),
    code: r.code ? String(r.code).trim().slice(0, 24) : undefined,
    dayOfWeek: r.dayOfWeek ? String(r.dayOfWeek).trim().slice(0, 40) : undefined,
    driver: r.driver ? String(r.driver).trim().slice(0, 80) : undefined,
    vehicleNo: r.vehicleNo ? String(r.vehicleNo).trim().slice(0, 32) : undefined,
    status,
    returnToShop: r.returnToShop !== false,
    stops: normalizeStops(r.stops),
    notes: r.notes ? String(r.notes).trim().slice(0, 400) : undefined,
    createdAt: String(r.createdAt || ""),
    updatedAt: String(r.updatedAt || ""),
    createdBy: String(r.createdBy || "system"),
    updatedBy: String(r.updatedBy || "system"),
  };
}

export async function listDeliveryRoutes(): Promise<DeliveryRoute[]> {
  const raw = await readJson<Partial<DeliveryRoute>[]>(await routesFile(), []);
  if (!Array.isArray(raw)) return [];
  return raw
    .map(normalizeRoute)
    .filter((r): r is DeliveryRoute => r !== null)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function getDeliveryRoute(id: string): Promise<DeliveryRoute | null> {
  return (await listDeliveryRoutes()).find((r) => r.id === id) ?? null;
}

export interface DeliveryRouteInput {
  name: string;
  code?: string;
  dayOfWeek?: string;
  driver?: string;
  vehicleNo?: string;
  status?: RouteStatus;
  returnToShop?: boolean;
  stops: { partyCode: number; note?: string }[];
  notes?: string;
}

export async function createDeliveryRoute(input: DeliveryRouteInput, by: string): Promise<DeliveryRoute> {
  const name = input.name.trim().slice(0, 120);
  if (!name) throw new Error("Enter a route name.");
  const stops = normalizeStops(input.stops);
  if (stops.length === 0) throw new Error("Select at least one customer stop for this route.");

  return serial(async () => {
    const all = await listDeliveryRoutes();
    const now = new Date().toISOString();
    const created: DeliveryRoute = {
      id: randomUUID(),
      name,
      code: input.code?.trim() ? input.code.trim().slice(0, 24) : undefined,
      dayOfWeek: input.dayOfWeek?.trim() ? input.dayOfWeek.trim().slice(0, 40) : undefined,
      driver: input.driver?.trim() ? input.driver.trim().slice(0, 80) : undefined,
      vehicleNo: input.vehicleNo?.trim() ? input.vehicleNo.trim().slice(0, 32) : undefined,
      status: input.status === "draft" || input.status === "archived" ? input.status : "active",
      returnToShop: input.returnToShop !== false,
      stops,
      notes: input.notes?.trim() ? input.notes.trim().slice(0, 400) : undefined,
      createdAt: now,
      updatedAt: now,
      createdBy: by,
      updatedBy: by,
    };
    await writeJson(await routesFile(), [created, ...all]);
    return created;
  });
}

export async function updateDeliveryRoute(
  id: string,
  input: DeliveryRouteInput,
  by: string,
): Promise<DeliveryRoute | null> {
  const name = input.name.trim().slice(0, 120);
  if (!name) throw new Error("Enter a route name.");
  const stops = normalizeStops(input.stops);
  if (stops.length === 0) throw new Error("Select at least one customer stop for this route.");

  return serial(async () => {
    const all = await listDeliveryRoutes();
    const idx = all.findIndex((r) => r.id === id);
    if (idx < 0) return null;
    const existing = all[idx];
    const updated: DeliveryRoute = {
      ...existing,
      name,
      code: input.code?.trim() ? input.code.trim().slice(0, 24) : undefined,
      dayOfWeek: input.dayOfWeek?.trim() ? input.dayOfWeek.trim().slice(0, 40) : undefined,
      driver: input.driver?.trim() ? input.driver.trim().slice(0, 80) : undefined,
      vehicleNo: input.vehicleNo?.trim() ? input.vehicleNo.trim().slice(0, 32) : undefined,
      status: input.status === "draft" || input.status === "archived" ? input.status : "active",
      returnToShop: input.returnToShop !== false,
      stops,
      notes: input.notes?.trim() ? input.notes.trim().slice(0, 400) : undefined,
      updatedAt: new Date().toISOString(),
      updatedBy: by,
    };
    all[idx] = updated;
    await writeJson(await routesFile(), all);
    return updated;
  });
}

export async function deleteDeliveryRoute(id: string): Promise<boolean> {
  return serial(async () => {
    const all = await listDeliveryRoutes();
    const next = all.filter((r) => r.id !== id);
    if (next.length === all.length) return false;
    await writeJson(await routesFile(), next);
    return true;
  });
}
