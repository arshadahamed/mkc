"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Check,
  Crosshair,
  ExternalLink,
  Link2,
  Loader2,
  MapPin,
  Route,
  Save,
} from "lucide-react";
import type { ShopLocationConfig } from "@/lib/routes-store";
import {
  buildGoogleMapsPinEmbedUrl,
  buildGoogleMapsPinUrl,
  formatCoords,
  isShortGoogleMapsUrl,
  isValidCoord,
  parseGoogleMapsInput,
  roundCoord,
} from "@/lib/route-geo";
import { Panel, Tag } from "@/components/ui";

export function ShopLocationSettingsCard({ initial }: { initial: ShopLocationConfig }) {
  const router = useRouter();
  const [name, setName] = useState(initial.name);
  const [address, setAddress] = useState(initial.address);
  const [latStr, setLatStr] = useState(String(initial.lat));
  const [lngStr, setLngStr] = useState(String(initial.lng));
  const [mapsPaste, setMapsPaste] = useState(initial.mapsUrl ?? "");
  const [parseNote, setParseNote] = useState<string | null>(null);
  const [resolving, setResolving] = useState(false);
  const [locating, setLocating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const latNum = Number(latStr);
  const lngNum = Number(lngStr);
  const hasValid = latStr.trim() !== "" && lngStr.trim() !== "" && isValidCoord(latNum, lngNum);

  const handlePasteChange = async (value: string) => {
    setMapsPaste(value);
    setStatus(null);
    if (!value.trim()) {
      setParseNote(null);
      return;
    }
    const direct = parseGoogleMapsInput(value);
    if (direct) {
      setLatStr(String(direct.lat));
      setLngStr(String(direct.lng));
      setParseNote(`Extracted coordinates: ${formatCoords(direct.lat, direct.lng)}`);
      return;
    }
    if (isShortGoogleMapsUrl(value)) {
      setResolving(true);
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
          setParseNote(`Resolved Google Maps pin: ${formatCoords(json.lat, json.lng)}`);
        } else {
          setParseNote(json.error || "Could not expand that short link — paste full URL or coordinates.");
        }
      } catch {
        setParseNote("Network error expanding link — type Latitude & Longitude below.");
      } finally {
        setResolving(false);
      }
      return;
    }
    setParseNote("Paste a Google Maps share link (maps.app.goo.gl), full URL with @lat,lng, or plain coordinates like 7.991188, 80.268813.");
  };

  const handleUseGps = () => {
    setStatus(null);
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setStatus({ tone: "error", text: "GPS geolocation is not available on this device/browser." });
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = roundCoord(pos.coords.latitude);
        const lng = roundCoord(pos.coords.longitude);
        setLatStr(String(lat));
        setLngStr(String(lng));
        setMapsPaste("");
        setParseNote(`Captured live device GPS (±${Math.round(pos.coords.accuracy)}m accuracy)`);
        setLocating(false);
      },
      (err) => {
        setLocating(false);
        setStatus({
          tone: "error",
          text:
            err.code === err.PERMISSION_DENIED
              ? "Location permission denied. Allow location access or enter Latitude & Longitude manually."
              : "Could not read GPS right now. Paste a Google Maps link or enter Latitude & Longitude directly.",
        });
      },
      { enableHighAccuracy: true, timeout: 12_000, maximumAge: 0 },
    );
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatus(null);
    if (!hasValid) {
      setStatus({ tone: "error", text: "Enter valid Latitude (-90 to 90) and Longitude (-180 to 180) coordinates." });
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/locations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "shop",
          name: name.trim() || initial.name,
          address: address.trim(),
          lat: latNum,
          lng: lngNum,
          mapsUrl: mapsPaste.trim() || undefined,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string; shop?: ShopLocationConfig };
      if (!res.ok || !json.ok || !json.shop) {
        setStatus({ tone: "error", text: json.error || "Could not save shop Google Maps location." });
        return;
      }
      setLatStr(String(json.shop.lat));
      setLngStr(String(json.shop.lng));
      setStatus({
        tone: "ok",
        text: `Shop Google Maps location saved (${formatCoords(json.shop.lat, json.shop.lng)}). All delivery routes now start and end here.`,
      });
      router.refresh();
    } catch {
      setStatus({ tone: "error", text: "Network error while saving shop location." });
    } finally {
      setSaving(false);
    }
  };

  const embedUrl = hasValid ? buildGoogleMapsPinEmbedUrl({ lat: latNum, lng: lngNum }, 16) : null;
  const openUrl = hasValid ? buildGoogleMapsPinUrl({ lat: latNum, lng: lngNum }) : null;

  return (
    <Panel
      title="Shop Google Maps location (Latitude & Longitude)"
      aside={
        <div className="flex flex-wrap items-center gap-2">
          <Tag tone={hasValid ? "green" : "red"}>
            <span className="tnum font-mono">
              {hasValid ? formatCoords(latNum, lngNum) : "Invalid coords"}
            </span>
          </Tag>
          <Link
            href="/routes"
            className="inline-flex items-center gap-1 text-xs font-semibold text-brand-strong hover:underline"
          >
            <Route size={12} aria-hidden />
            Routes &amp; maps
          </Link>
        </div>
      }
    >
      <div className="grid gap-5 p-4 lg:grid-cols-12">
        <form onSubmit={handleSave} className="flex flex-col gap-4 lg:col-span-7">
          {/* Quick Google Maps Paste + Live GPS */}
          <div className="rounded-xl border border-brand/25 bg-brand-soft/30 p-3.5">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="settings-shop-maps-paste" className="inline-flex items-center gap-1.5 text-xs font-semibold text-brand-strong">
                <Link2 size={13} aria-hidden />
                Paste Google Maps link or coordinates (optional)
              </label>
              <button
                type="button"
                onClick={handleUseGps}
                disabled={locating}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-brand/35 bg-surface px-2.5 text-xs font-semibold text-brand-strong transition-colors hover:bg-brand hover:text-white disabled:opacity-60"
              >
                {locating ? <Loader2 size={13} className="animate-spin" aria-hidden /> : <Crosshair size={13} aria-hidden />}
                Use my current GPS
              </button>
            </div>
            <input
              id="settings-shop-maps-paste"
              type="text"
              value={mapsPaste}
              onChange={(e) => void handlePasteChange(e.target.value)}
              placeholder="e.g. https://maps.app.goo.gl/...  or  7.991188, 80.268813"
              className="field-input w-full"
            />
            {parseNote && (
              <p className={`mt-1.5 flex items-center gap-1 text-xs ${hasValid ? "font-medium text-brand-strong" : "text-ink-3"}`}>
                {resolving ? (
                  <Loader2 size={13} className="shrink-0 animate-spin" aria-hidden />
                ) : (
                  hasValid && <Check size={13} className="shrink-0" aria-hidden />
                )}
                <span>{parseNote}</span>
              </p>
            )}
          </div>

          {/* Explicit Latitude & Longitude */}
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-xs font-medium text-ink-3">
              Latitude
              <input
                type="number"
                step="any"
                required
                min={-90}
                max={90}
                value={latStr}
                onChange={(e) => {
                  setLatStr(e.target.value);
                  setMapsPaste("");
                  setParseNote(null);
                  setStatus(null);
                }}
                placeholder="7.991188"
                className="field-input tnum w-full font-mono"
              />
              <span className="font-normal text-ink-3">North / South decimal degrees (e.g. 7.991188).</span>
            </label>
            <label className="flex flex-col gap-1 text-xs font-medium text-ink-3">
              Longitude
              <input
                type="number"
                step="any"
                required
                min={-180}
                max={180}
                value={lngStr}
                onChange={(e) => {
                  setLngStr(e.target.value);
                  setMapsPaste("");
                  setParseNote(null);
                  setStatus(null);
                }}
                placeholder="80.268813"
                className="field-input tnum w-full font-mono"
              />
              <span className="font-normal text-ink-3">East / West decimal degrees (e.g. 80.268813).</span>
            </label>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-xs font-medium text-ink-3">
              Shop pin name
              <input
                type="text"
                required
                maxLength={100}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="M.K.C. Trade Center (Our Shop)"
                className="field-input w-full"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs font-medium text-ink-3">
              Map address label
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

          <p className="text-xs text-ink-3">
            Used automatically as the <b>Start Point</b> and <b>End Point</b> for every Google Maps delivery route in{" "}
            <Link href="/routes" className="font-semibold text-brand-strong hover:underline">
              Routes &amp; maps
            </Link>{" "}
            and shop-to-customer directions on customer cards. Saved in{" "}
            <code className="rounded bg-sunken px-1 py-0.5 text-[0.68rem]">data/customer-locations.json</code>.
          </p>

          {status && (
            <div
              role={status.tone === "error" ? "alert" : "status"}
              className={`rounded-lg border px-3.5 py-2.5 text-xs font-medium ${
                status.tone === "error"
                  ? "border-danger/35 bg-danger-soft text-danger"
                  : "border-brand/35 bg-brand-soft/65 text-brand-strong"
              }`}
            >
              {status.text}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="submit"
              disabled={saving || !hasValid}
              className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-brand px-4 text-sm font-semibold text-white shadow-xs transition-opacity hover:opacity-90 disabled:opacity-50 md:h-9 md:text-xs"
            >
              {saving ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Save size={14} aria-hidden />}
              Save Google Maps location
            </button>
            {openUrl && (
              <a
                href={openUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-rule bg-surface px-3.5 text-sm font-semibold text-ink-2 transition-colors hover:border-brand hover:text-brand-strong md:h-9 md:text-xs"
              >
                <MapPin size={14} aria-hidden />
                Open in Google Maps
                <ExternalLink size={12} aria-hidden />
              </a>
            )}
          </div>
        </form>

        {/* Live Embedded Google Maps Preview */}
        <div className="flex flex-col overflow-hidden rounded-xl border border-rule bg-canvas lg:col-span-5">
          <div className="flex items-center justify-between gap-2 border-b border-rule px-3 py-2 text-xs">
            <span className="font-semibold text-ink-2">Live Google Maps Preview</span>
            {hasValid && (
              <span className="tnum font-mono text-[0.68rem] text-ink-3">{formatCoords(latNum, lngNum)}</span>
            )}
          </div>
          {embedUrl ? (
            <iframe
              key={embedUrl}
              title="Shop Google Maps preview"
              src={embedUrl}
              loading="lazy"
              referrerPolicy="no-referrer-when-downgrade"
              className="h-64 w-full flex-1 border-0 lg:min-h-[18rem]"
            />
          ) : (
            <div className="grid h-64 flex-1 place-items-center p-6 text-center text-xs text-ink-3">
              Enter valid Latitude &amp; Longitude coordinates to preview your shop pin on Google Maps.
            </div>
          )}
        </div>
      </div>
    </Panel>
  );
}
