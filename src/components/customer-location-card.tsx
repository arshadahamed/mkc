"use client";

import { useState } from "react";
import Link from "next/link";
import {
  ChevronDown,
  ChevronUp,
  ExternalLink,
  MapPin,
  Navigation,
  Pencil,
  Route,
} from "lucide-react";
import type { CustomerLocation, ShopLocationConfig } from "@/lib/routes-store";
import {
  buildGoogleMapsDirectionsUrl,
  buildGoogleMapsPinEmbedUrl,
  buildGoogleMapsPinUrl,
  formatCoords,
  roadKm,
} from "@/lib/route-geo";
import { LocationEditorModal } from "@/components/location-editor-modal";

export function CustomerLocationCard({
  partyCode,
  partyName,
  town,
  address,
  phone,
  initialLocation,
  shop,
}: {
  partyCode: number;
  partyName: string;
  town?: string | null;
  address?: string | null;
  phone?: string | null;
  initialLocation: CustomerLocation | null;
  shop: ShopLocationConfig;
}) {
  const [loc, setLoc] = useState<CustomerLocation | null>(initialLocation);
  const [modalOpen, setModalOpen] = useState(false);
  const [showMap, setShowMap] = useState(false);

  const dist = loc ? roadKm(shop, loc) : null;
  const directionsUrl = loc ? buildGoogleMapsDirectionsUrl(shop, [loc], true) : null;
  const pinUrl = loc ? buildGoogleMapsPinUrl(loc) : null;
  const embedUrl = loc ? buildGoogleMapsPinEmbedUrl(loc, 15) : null;

  return (
    <section className="no-print mb-5 overflow-hidden rounded-xl border border-rule bg-surface">
      <div className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <span
            className={`mt-0.5 grid size-9 shrink-0 place-items-center rounded-xl ${
              loc ? "bg-brand-soft text-brand-strong" : "bg-sunken text-ink-3"
            }`}
          >
            <MapPin size={17} aria-hidden />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-sm font-bold text-ink">Delivery GPS Location</h2>
              {loc ? (
                <span className="tnum rounded-full bg-brand-soft px-2 py-0.25 text-[0.68rem] font-semibold text-brand-strong">
                  Pinned · ~{dist} km from shop
                </span>
              ) : (
                <span className="rounded-full bg-sunken px-2 py-0.25 text-[0.68rem] font-medium text-ink-3">
                  Not pinned yet
                </span>
              )}
            </div>
            {loc ? (
              <div className="mt-0.5 space-y-0.5 text-xs text-ink-2">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span className="tnum font-mono text-[0.72rem] text-ink-3">{formatCoords(loc.lat, loc.lng)}</span>
                  {(loc.town || loc.address) && (
                    <span>&middot; {[loc.town, loc.address].filter(Boolean).join(" — ")}</span>
                  )}
                </div>
                {loc.notes && <div className="text-coconut-ink">Note: {loc.notes}</div>}
              </div>
            ) : (
              <p className="mt-0.5 text-xs text-ink-3">
                Save this customer&rsquo;s GPS coordinates to include them in Google Maps delivery routes from our shop.
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
          {loc && directionsUrl && pinUrl ? (
            <>
              <a
                href={directionsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand px-3 text-xs font-semibold text-white transition-opacity hover:opacity-90"
              >
                <Navigation size={13} aria-hidden />
                Google Maps from Shop
                <ExternalLink size={12} aria-hidden />
              </a>
              <Link
                href={`/routes?add=${partyCode}`}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-brand/35 bg-brand-soft/50 px-3 text-xs font-semibold text-brand-strong hover:bg-brand hover:text-white"
              >
                <Route size={13} aria-hidden />
                Plan route
              </Link>
              <button
                type="button"
                onClick={() => setShowMap((v) => !v)}
                className="inline-flex h-9 items-center gap-1 rounded-lg border border-rule bg-surface px-2.5 text-xs font-semibold text-ink-2 hover:border-brand hover:text-brand-strong"
              >
                {showMap ? (
                  <>
                    Hide map <ChevronUp size={13} aria-hidden />
                  </>
                ) : (
                  <>
                    Preview map <ChevronDown size={13} aria-hidden />
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => setModalOpen(true)}
                className="inline-flex h-9 items-center gap-1 rounded-lg border border-rule bg-surface px-2.5 text-xs font-semibold text-ink-2 hover:border-brand hover:text-brand-strong"
              >
                <Pencil size={12} aria-hidden />
                Edit
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => setModalOpen(true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand px-3.5 text-xs font-semibold text-white transition-opacity hover:opacity-90"
            >
              <MapPin size={14} aria-hidden />
              Pin customer location
            </button>
          )}
        </div>
      </div>

      {loc && showMap && embedUrl && (
        <div className="border-t border-rule bg-canvas">
          <iframe
            title={`Google Maps location for ${partyName}`}
            src={embedUrl}
            loading="lazy"
            referrerPolicy="no-referrer-when-downgrade"
            className="h-64 w-full border-0"
          />
        </div>
      )}

      <LocationEditorModal
        open={modalOpen}
        mode="customer"
        customer={{
          partyCode,
          partyName,
          town: town ?? undefined,
          address: address ?? undefined,
          phone: phone ?? undefined,
          existing: loc,
        }}
        shop={shop}
        onClose={() => setModalOpen(false)}
        onSavedCustomer={(saved) => setLoc(saved)}
        onDeletedCustomer={() => {
          setLoc(null);
          setShowMap(false);
        }}
      />
    </section>
  );
}
