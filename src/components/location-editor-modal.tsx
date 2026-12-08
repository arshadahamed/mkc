"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  Check,
  Crosshair,
  ExternalLink,
  Link2,
  Loader2,
  MapPin,
  Save,
  Trash2,
  X,
} from "lucide-react";
import type { CustomerLocation, ShopLocationConfig } from "@/lib/routes-store";
import {
  buildGoogleMapsPinEmbedUrl,
  buildGoogleMapsPinUrl,
  isShortGoogleMapsUrl,
  isValidCoord,
  parseGoogleMapsInput,
  roundCoord,
} from "@/lib/route-geo";

export interface CustomerLocationSeed {
  partyCode: number;
  partyName: string;
  town?: string;
  address?: string;
  phone?: string;
  existing?: CustomerLocation | null;
}

export function LocationEditorModal({
  open,
  mode,
  customer,
  shop,
  onClose,
  onSavedCustomer,
  onDeletedCustomer,
  onSavedShop,
}: {
  open: boolean;
  mode: "customer" | "shop";
  customer?: CustomerLocationSeed | null;
  shop?: ShopLocationConfig | null;
  onClose: () => void;
  onSavedCustomer?: (loc: CustomerLocation) => void;
  onDeletedCustomer?: (partyCode: number) => void;
  onSavedShop?: (shop: ShopLocationConfig) => void;
}) {
  const [name, setName] = useState("");
  const [town, setTown] = useState("");
  const [address, setAddress] = useState("");
  const [phone, setPhone] = useState("");
  const [notes, setNotes] = useState("");
  const [mapsPaste, setMapsPaste] = useState("");
  const [latStr, setLatStr] = useState("");
  const [lngStr, setLngStr] = useState("");
  const [parseNote, setParseNote] = useState<string | null>(null);
  const [resolvingLink, setResolvingLink] = useState(false);
  const [locating, setLocating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Reset form fields whenever modal opens with new target
  const targetKey = open
    ? mode === "shop"
      ? `shop:${shop?.lat ?? ""},${shop?.lng ?? ""}`
      : `cust:${customer?.partyCode ?? ""}:${customer?.existing?.updatedAt ?? ""}`
    : "closed";

  const [lastKey, setLastKey] = useState(targetKey);
  if (targetKey !== lastKey) {
    setLastKey(targetKey);
    if (open) {
      setError(null);
      setParseNote(null);
      if (mode === "shop" && shop) {
        setName(shop.name || "M.K.C. Trade Center (Our Shop)");
        setTown("");
        setAddress(shop.address || "");
        setPhone("");
        setNotes("");
        setMapsPaste(shop.mapsUrl || "");
        setLatStr(String(shop.lat));
        setLngStr(String(shop.lng));
      } else if (mode === "customer" && customer) {
        const ex = customer.existing;
        setName(ex?.partyName || customer.partyName);
        setTown(ex?.town || customer.town || "");
        setAddress(ex?.address || customer.address || "");
        setPhone(ex?.phone || customer.phone || "");
        setNotes(ex?.notes || "");
        setMapsPaste(ex?.mapsUrl || "");
        setLatStr(ex ? String(ex.lat) : "");
        setLngStr(ex ? String(ex.lng) : "");
      }
    }
  }

  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  if (!open || typeof document === "undefined") return null;

  const latNum = Number(latStr);
  const lngNum = Number(lngStr);
  const hasValidPin = latStr.trim() !== "" && lngStr.trim() !== "" && isValidCoord(latNum, lngNum);

  const handlePasteChange = async (value: string) => {
    setMapsPaste(value);
    setError(null);
    if (!value.trim()) {
      setParseNote(null);
      return;
    }
    const parsed = parseGoogleMapsInput(value);
    if (parsed) {
      setLatStr(String(parsed.lat));
      setLngStr(String(parsed.lng));
      setParseNote(`Extracted GPS coordinates: ${parsed.lat}, ${parsed.lng}`);
      return;
    }
    if (isShortGoogleMapsUrl(value)) {
      setResolvingLink(true);
      setParseNote("Resolving Google Maps short share link...");
      try {
        const res = await fetch("/api/locations", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ kind: "resolve", mapsUrl: value.trim() }),
        });
        const json = (await res.json()) as { ok?: boolean; lat?: number; lng?: number; error?: string };
        if (res.ok && json.ok && typeof json.lat === "number" && typeof json.lng === "number") {
          setLatStr(String(json.lat));
          setLngStr(String(json.lng));
          setParseNote(`Resolved Google Maps pin: ${json.lat}, ${json.lng}`);
        } else {
          setParseNote(json.error || "Could not expand that short link — paste full URL or coordinates.");
        }
      } catch {
        setParseNote("Network error expanding short link — paste coordinates like 7.4863, 80.3623.");
      } finally {
        setResolvingLink(false);
      }
      return;
    }
    setParseNote("Paste a Google Maps share link (maps.app.goo.gl), full URL with @lat,lng, or plain coordinates like 7.4863, 80.3623.");
  };

  const useCurrentGps = () => {
    setError(null);
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setError("GPS geolocation is not supported on this device or browser.");
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = roundCoord(pos.coords.latitude);
        const lng = roundCoord(pos.coords.longitude);
        setLatStr(String(lat));
        setLngStr(String(lng));
        setParseNote(`Captured live device GPS (±${Math.round(pos.coords.accuracy)}m accuracy)`);
        setLocating(false);
      },
      (geoErr) => {
        setLocating(false);
        setError(
          geoErr.code === geoErr.PERMISSION_DENIED
            ? "Location permission denied. Allow location access in your browser or paste a Google Maps link instead."
            : "Could not read GPS location right now. Try pasting coordinates from Google Maps.",
        );
      },
      { enableHighAccuracy: true, timeout: 12_000, maximumAge: 0 },
    );
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!hasValidPin) {
      setError("Enter valid Latitude and Longitude, paste a Google Maps link, or tap Use Current GPS.");
      return;
    }
    setSaving(true);
    try {
      const payload =
        mode === "shop"
          ? {
              kind: "shop",
              name: name.trim(),
              address: address.trim(),
              lat: latNum,
              lng: lngNum,
              mapsUrl: mapsPaste.trim() || undefined,
            }
          : {
              partyCode: customer!.partyCode,
              partyName: name.trim() || customer!.partyName,
              town: town.trim() || undefined,
              address: address.trim() || undefined,
              phone: phone.trim() || undefined,
              notes: notes.trim() || undefined,
              lat: latNum,
              lng: lngNum,
              mapsUrl: mapsPaste.trim() || undefined,
            };

      const res = await fetch("/api/locations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string; location?: CustomerLocation; shop?: ShopLocationConfig };
      if (!res.ok || !json.ok) {
        setError(json.error || "Could not save location.");
        return;
      }
      if (mode === "shop" && json.shop) onSavedShop?.(json.shop);
      if (mode === "customer" && json.location) onSavedCustomer?.(json.location);
      onClose();
    } catch {
      setError("Network error while saving location.");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (mode !== "customer" || !customer?.existing) return;
    if (!window.confirm(`Remove saved GPS location for ${customer.partyName}?`)) return;
    setDeleting(true);
    setError(null);
    try {
      const res = await fetch(`/api/locations?partyCode=${customer.partyCode}`, { method: "DELETE" });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        setError(json.error || "Could not delete saved location.");
        return;
      }
      onDeletedCustomer?.(customer.partyCode);
      onClose();
    } catch {
      setError("Network error while deleting location.");
    } finally {
      setDeleting(false);
    }
  };

  const embedUrl = hasValidPin ? buildGoogleMapsPinEmbedUrl({ lat: latNum, lng: lngNum }, 15) : null;
  const openUrl = hasValidPin ? buildGoogleMapsPinUrl({ lat: latNum, lng: lngNum }) : null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={mode === "shop" ? "Edit shop start and end location" : "Edit customer delivery location"}
      className="no-print fixed inset-0 z-[80] flex items-end justify-center bg-slate/65 p-0 backdrop-blur-[3px] sm:items-center sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-3xl border border-rule bg-surface shadow-2xl sm:max-w-2xl sm:rounded-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-rule px-5 py-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand-strong">
              <MapPin size={18} aria-hidden />
            </span>
            <div className="min-w-0">
              <h2 className="truncate font-display text-base font-bold text-ink">
                {mode === "shop"
                  ? "Shop HQ Start & End Pin"
                  : customer?.existing
                    ? `Edit Location · ${customer.partyName}`
                    : `Pin Location · ${customer?.partyName ?? "Customer"}`}
              </h2>
              <p className="text-xs text-ink-3">
                {mode === "shop"
                  ? "Every Google Maps delivery route starts from and returns to this shop location."
                  : "Saved locally in data/customer-locations.json (never modifies BUSY)."}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close location editor"
            className="grid size-8 shrink-0 place-items-center rounded-lg text-ink-3 hover:bg-sunken hover:text-ink"
          >
            <X size={17} aria-hidden />
          </button>
        </div>

        <form onSubmit={handleSave} className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          <div className="flex flex-col gap-4">
            {/* Quick Capture Bar: Google Maps Paste + Live GPS */}
            <div className="rounded-xl border border-brand/25 bg-brand-soft/30 p-3.5">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="maps-paste-input" className="inline-flex items-center gap-1.5 text-xs font-semibold text-brand-strong">
                  <Link2 size={13} aria-hidden />
                  Paste Google Maps link or coordinates
                </label>
                <button
                  type="button"
                  onClick={useCurrentGps}
                  disabled={locating}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-brand/35 bg-surface px-2.5 text-xs font-semibold text-brand-strong transition-colors hover:bg-brand hover:text-white disabled:opacity-60"
                >
                  {locating ? <Loader2 size={13} className="animate-spin" aria-hidden /> : <Crosshair size={13} aria-hidden />}
                  Use my current GPS
                </button>
              </div>
              <input
                id="maps-paste-input"
                type="text"
                value={mapsPaste}
                onChange={(e) => handlePasteChange(e.target.value)}
                placeholder="e.g. https://www.google.com/maps/place/.../@7.991188,80.268813,17z  or  7.991188, 80.268813"
                className="field-input w-full"
              />
              {parseNote && (
                <p className={`mt-1.5 flex items-center gap-1 text-xs ${hasValidPin ? "font-medium text-brand-strong" : "text-ink-3"}`}>
                  {resolvingLink ? (
                    <Loader2 size={13} className="shrink-0 animate-spin" aria-hidden />
                  ) : (
                    hasValidPin && <Check size={13} className="shrink-0" aria-hidden />
                  )}
                  <span>{parseNote}</span>
                </p>
              )}
            </div>

            {/* Coordinates Row */}
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-xs font-medium text-ink-3">
                Latitude
                <input
                  type="number"
                  step="any"
                  required
                  value={latStr}
                  onChange={(e) => setLatStr(e.target.value)}
                  placeholder="7.991188"
                  className="field-input tnum w-full font-mono"
                />
              </label>
              <label className="flex flex-col gap-1 text-xs font-medium text-ink-3">
                Longitude
                <input
                  type="number"
                  step="any"
                  required
                  value={lngStr}
                  onChange={(e) => setLngStr(e.target.value)}
                  placeholder="80.268813"
                  className="field-input tnum w-full font-mono"
                />
              </label>
            </div>

            {/* Metadata Fields */}
            {mode === "shop" ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-1 text-xs font-medium text-ink-3">
                  Shop name
                  <input
                    type="text"
                    required
                    maxLength={100}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="M.K.C. Trade Center"
                    className="field-input w-full"
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-ink-3">
                  Shop address
                  <input
                    type="text"
                    maxLength={200}
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="No. 69, Kurunegala Road, Galgamuwa"
                    className="field-input w-full"
                  />
                </label>
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-1 text-xs font-medium text-ink-3">
                  Town / Area
                  <input
                    type="text"
                    maxLength={100}
                    value={town}
                    onChange={(e) => setTown(e.target.value)}
                    placeholder="e.g. Kekirawa, Dambulla, Wariyapola"
                    className="field-input w-full"
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-ink-3">
                  Delivery contact phone
                  <input
                    type="tel"
                    maxLength={40}
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="e.g. 077 123 4567"
                    className="field-input w-full"
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-ink-3 sm:col-span-2">
                  Address / Landmark
                  <input
                    type="text"
                    maxLength={220}
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="e.g. Opposite main bus stand, next to People's Bank"
                    className="field-input w-full"
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-ink-3 sm:col-span-2">
                  Delivery / unloading notes
                  <input
                    type="text"
                    maxLength={300}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="e.g. Lorry entrance behind store, call 15 mins before arriving"
                    className="field-input w-full"
                  />
                </label>
              </div>
            )}

            {/* Live Google Maps Pin Preview */}
            {embedUrl && openUrl && (
              <div className="overflow-hidden rounded-xl border border-rule bg-canvas">
                <div className="flex items-center justify-between gap-2 border-b border-rule px-3 py-2 text-xs">
                  <span className="font-semibold text-ink-2">Google Maps Pin Preview</span>
                  <a
                    href={openUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-semibold text-brand-strong hover:underline"
                  >
                    Open in Google Maps
                    <ExternalLink size={12} aria-hidden />
                  </a>
                </div>
                <iframe
                  title="Google Maps location preview"
                  src={embedUrl}
                  loading="lazy"
                  referrerPolicy="no-referrer-when-downgrade"
                  className="h-52 w-full border-0"
                />
              </div>
            )}

            {error && (
              <div role="alert" className="rounded-lg border border-danger/35 bg-danger-soft px-3.5 py-2.5 text-xs font-medium text-danger">
                {error}
              </div>
            )}
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-rule pt-4">
            <div>
              {mode === "customer" && customer?.existing && (
                <button
                  type="button"
                  onClick={handleDelete}
                  disabled={deleting || saving}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-danger/35 bg-danger-soft/55 px-3 text-xs font-semibold text-danger transition-colors hover:bg-danger hover:text-white disabled:opacity-50"
                >
                  {deleting ? <Loader2 size={13} className="animate-spin" aria-hidden /> : <Trash2 size={13} aria-hidden />}
                  Delete pin
                </button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="inline-flex h-9 items-center rounded-lg border border-rule bg-surface px-3.5 text-xs font-semibold text-ink-2 hover:bg-sunken"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || !hasValidPin}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand px-4 text-xs font-semibold text-white shadow-xs transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                {saving ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Save size={14} aria-hidden />}
                {mode === "shop" ? "Save shop pin" : "Save location"}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}
