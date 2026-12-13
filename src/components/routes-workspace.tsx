"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Building2,
  CalendarDays,
  Check,
  Clock,
  Compass,
  Copy,
  ExternalLink,
  Flag,
  Loader2,
  MapPin,
  MapPinned,
  Navigation,
  Pencil,
  Phone,
  Plus,
  Printer,
  Route,
  Save,
  Search,
  Sparkles,
  Trash2,
  Truck,
  X,
} from "lucide-react";
import type { RoutingCustomerOption } from "@/lib/queries/customers";
import type { CustomerLocation, DeliveryRoute, RouteStatus, ShopLocationConfig } from "@/lib/routes-store";
import type { RouteDispatchRecord } from "@/lib/dispatch-store";
import { RouteDispatchPanel } from "@/components/route-dispatch-panel";
import {
  buildGoogleMapsDirectionsUrl,
  buildGoogleMapsPinEmbedUrl,
  buildGoogleMapsPinUrl,
  buildGoogleMapsRouteEmbedUrl,
  estimateRouteMetrics,
  formatCoords,
  formatDuration,
  MAX_EMBED_STOPS,
  optimizeStopOrder,
  roadKm,
} from "@/lib/route-geo";
import { LocationEditorModal, type CustomerLocationSeed } from "@/components/location-editor-modal";
import { int } from "@/lib/format";

type WorkspaceTab = "planner" | "dispatch" | "locations" | "shop";

interface DraftStop {
  partyCode: number;
  note: string;
}

const DAYS = ["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday", "Daily", "Weekly", "On demand"] as const;

export function RoutesWorkspace({
  initialShop,
  initialLocations,
  initialRoutes,
  initialDispatches,
  companyName,
  todayIso,
  customers,
  isAdmin,
  preAddPartyCode,
}: {
  initialShop: ShopLocationConfig;
  initialLocations: CustomerLocation[];
  initialRoutes: DeliveryRoute[];
  initialDispatches: RouteDispatchRecord[];
  companyName: string;
  todayIso: string;
  customers: RoutingCustomerOption[];
  isAdmin: boolean;
  preAddPartyCode?: number | null;
}) {
  const [tab, setTab] = useState<WorkspaceTab>("planner");
  const [shop, setShop] = useState<ShopLocationConfig>(initialShop);
  const [locations, setLocations] = useState<CustomerLocation[]>(initialLocations);
  const [routes, setRoutes] = useState<DeliveryRoute[]>(initialRoutes);

  // Route Planner form state (if `preAddPartyCode` passed from Customer page, seed a new route with it)
  const initialSelectedRoute = !preAddPartyCode && initialRoutes.length > 0 ? initialRoutes[0] : null;
  const [editingId, setEditingId] = useState<string | null>(initialSelectedRoute?.id ?? null);
  const [routeName, setRouteName] = useState(initialSelectedRoute?.name ?? "");
  const [routeCode, setRouteCode] = useState(initialSelectedRoute?.code ?? "");
  const [dayOfWeek, setDayOfWeek] = useState(initialSelectedRoute?.dayOfWeek ?? "");
  const [driver, setDriver] = useState(initialSelectedRoute?.driver ?? "");
  const [vehicleNo, setVehicleNo] = useState(initialSelectedRoute?.vehicleNo ?? "");
  const [status, setStatus] = useState<RouteStatus>(initialSelectedRoute?.status ?? "active");
  const [returnToShop, setReturnToShop] = useState<boolean>(initialSelectedRoute ? initialSelectedRoute.returnToShop : true);
  const [routeNotes, setRouteNotes] = useState(initialSelectedRoute?.notes ?? "");
  const [stops, setStops] = useState<DraftStop[]>(() => {
    if (preAddPartyCode) return [{ partyCode: preAddPartyCode, note: "" }];
    return (initialSelectedRoute?.stops ?? []).map((s) => ({ partyCode: s.partyCode, note: s.note ?? "" }));
  });

  // Search / filters
  const [pickerQuery, setPickerQuery] = useState("");
  const [pickerPinnedOnly, setPickerPinnedOnly] = useState(false);
  const [locQuery, setLocQuery] = useState("");
  const [locFilter, setLocFilter] = useState<"all" | "pinned" | "missing">("all");

  // Feedback & modal state
  const [savingRoute, setSavingRoute] = useState(false);
  const [deletingRouteId, setDeletingRouteId] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [modalState, setModalState] = useState<{
    open: boolean;
    mode: "customer" | "shop";
    customer: CustomerLocationSeed | null;
  }>({ open: false, mode: "customer", customer: null });

  const locationMap = useMemo(() => new Map(locations.map((l) => [l.partyCode, l])), [locations]);
  const customerMap = useMemo(() => new Map(customers.map((c) => [c.code, c])), [customers]);
  const selectedCodes = useMemo(() => new Set(stops.map((s) => s.partyCode)), [stops]);

  // Resolved stop details joined with BUSY customer info + saved GPS coordinates
  const resolvedStops = useMemo(
    () =>
      stops.map((s, idx) => {
        const loc = locationMap.get(s.partyCode) ?? null;
        const cust = customerMap.get(s.partyCode) ?? null;
        return {
          ...s,
          index: idx + 1,
          name: cust?.name || loc?.partyName || `Customer #${s.partyCode}`,
          town: loc?.town || cust?.town || null,
          address: loc?.address || cust?.address || null,
          phone: loc?.phone || cust?.mobile || null,
          location: loc,
        };
      }),
    [stops, locationMap, customerMap],
  );

  const mappedStops = useMemo(
    () => resolvedStops.filter((s): s is typeof s & { location: CustomerLocation } => s.location !== null),
    [resolvedStops],
  );
  const unmappedStops = useMemo(() => resolvedStops.filter((s) => s.location === null), [resolvedStops]);

  const mappedCoords = useMemo(() => mappedStops.map((s) => ({ lat: s.location.lat, lng: s.location.lng })), [mappedStops]);
  const metrics = useMemo(() => estimateRouteMetrics(shop, mappedCoords, returnToShop), [shop, mappedCoords, returnToShop]);
  const googleMapsUrl = useMemo(() => buildGoogleMapsDirectionsUrl(shop, mappedCoords, returnToShop), [shop, mappedCoords, returnToShop]);
  const googleEmbedUrl = useMemo(() => buildGoogleMapsRouteEmbedUrl(shop, mappedCoords, returnToShop), [shop, mappedCoords, returnToShop]);

  // Customer picker filtered list (for adding stops to the route)
  const pickerResults = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase();
    return customers
      .filter((c) => {
        if (pickerPinnedOnly && !locationMap.has(c.code)) return false;
        if (!q) return true;
        const loc = locationMap.get(c.code);
        return (
          c.name.toLowerCase().includes(q) ||
          (c.town ?? "").toLowerCase().includes(q) ||
          (loc?.town ?? "").toLowerCase().includes(q) ||
          (c.mobile ?? "").toLowerCase().includes(q) ||
          String(c.code).includes(q)
        );
      })
      .sort((a, b) => {
        // Show pinned customers first so mapping is fast
        const ap = locationMap.has(a.code) ? 0 : 1;
        const bp = locationMap.has(b.code) ? 0 : 1;
        if (ap !== bp) return ap - bp;
        return a.name.localeCompare(b.name);
      })
      .slice(0, 60);
  }, [customers, locationMap, pickerQuery, pickerPinnedOnly]);

  // Customer locations directory list (Tab 2)
  const directoryRows = useMemo(() => {
    const q = locQuery.trim().toLowerCase();
    return customers
      .filter((c) => {
        const hasPin = locationMap.has(c.code);
        if (locFilter === "pinned" && !hasPin) return false;
        if (locFilter === "missing" && hasPin) return false;
        if (!q) return true;
        const loc = locationMap.get(c.code);
        return (
          c.name.toLowerCase().includes(q) ||
          (c.town ?? "").toLowerCase().includes(q) ||
          (loc?.town ?? "").toLowerCase().includes(q) ||
          (loc?.address ?? "").toLowerCase().includes(q) ||
          (c.mobile ?? "").toLowerCase().includes(q) ||
          String(c.code).includes(q)
        );
      })
      .sort((a, b) => {
        const ap = locationMap.has(a.code) ? 0 : 1;
        const bp = locationMap.has(b.code) ? 0 : 1;
        if (ap !== bp) return ap - bp;
        return a.name.localeCompare(b.name);
      });
  }, [customers, locationMap, locQuery, locFilter]);

  const loadRoute = (r: DeliveryRoute) => {
    setEditingId(r.id);
    setRouteName(r.name);
    setRouteCode(r.code ?? "");
    setDayOfWeek(r.dayOfWeek ?? "");
    setDriver(r.driver ?? "");
    setVehicleNo(r.vehicleNo ?? "");
    setStatus(r.status);
    setReturnToShop(r.returnToShop);
    setRouteNotes(r.notes ?? "");
    setStops(r.stops.map((s) => ({ partyCode: s.partyCode, note: s.note ?? "" })));
    setBanner(null);
    setTab("planner");
  };

  const startNewRoute = () => {
    setEditingId(null);
    setRouteName("");
    setRouteCode("");
    setDayOfWeek("");
    setDriver("");
    setVehicleNo("");
    setStatus("active");
    setReturnToShop(true);
    setRouteNotes("");
    setStops([]);
    setBanner(null);
    setTab("planner");
  };

  const duplicateCurrentRoute = () => {
    setEditingId(null);
    setRouteName(routeName ? `${routeName} (Copy)` : "New Delivery Route");
    setBanner({ tone: "ok", text: "Duplicated as a new unsaved route — adjust stops and click Save Route." });
  };

  const addStop = (partyCode: number) => {
    if (selectedCodes.has(partyCode)) return;
    setStops((prev) => [...prev, { partyCode, note: "" }]);
  };

  const removeStop = (partyCode: number) => {
    setStops((prev) => prev.filter((s) => s.partyCode !== partyCode));
  };

  const moveStop = (index: number, delta: -1 | 1) => {
    setStops((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(index, 1);
      copy.splice(target, 0, item);
      return copy;
    });
  };

  const updateStopNote = (partyCode: number, note: string) => {
    setStops((prev) => prev.map((s) => (s.partyCode === partyCode ? { ...s, note } : s)));
  };

  const handleOptimize = () => {
    if (mappedStops.length < 3) {
      setBanner({ tone: "error", text: "Add at least 3 pinned customer stops to optimize route order." });
      return;
    }
    const beforeKm = metrics.totalRoadKm;
    const pinnedWithCoords = mappedStops.map((s) => ({
      partyCode: s.partyCode,
      note: s.note,
      lat: s.location.lat,
      lng: s.location.lng,
    }));
    const optimized = optimizeStopOrder(shop, pinnedWithCoords, returnToShop);
    const trailingUnmapped = unmappedStops.map((s) => ({ partyCode: s.partyCode, note: s.note }));
    setStops([...optimized.map((o) => ({ partyCode: o.partyCode, note: o.note })), ...trailingUnmapped]);
    const afterMetrics = estimateRouteMetrics(shop, optimized, returnToShop);
    const saved = Math.max(0, Math.round((beforeKm - afterMetrics.totalRoadKm) * 10) / 10);
    setBanner({
      tone: "ok",
      text:
        saved > 0.2
          ? `Route optimized! Cut approximately ${saved} km (now ~${afterMetrics.totalRoadKm} km ${returnToShop ? "round-trip" : "one-way"}).`
          : `Stops are already in the shortest order (~${afterMetrics.totalRoadKm} km).`,
    });
  };

  const handleSaveRoute = async (e: React.FormEvent) => {
    e.preventDefault();
    setBanner(null);
    if (!routeName.trim()) {
      setBanner({ tone: "error", text: "Enter a route name (e.g. Monday Dambulla Run)." });
      return;
    }
    if (!stops.length) {
      setBanner({ tone: "error", text: "Select at least one customer stop before saving." });
      return;
    }

    setSavingRoute(true);
    try {
      const method = editingId ? "PUT" : "POST";
      const res = await fetch("/api/routes", {
        method,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          id: editingId ?? undefined,
          name: routeName.trim(),
          code: routeCode.trim() || undefined,
          dayOfWeek: dayOfWeek.trim() || undefined,
          driver: driver.trim() || undefined,
          vehicleNo: vehicleNo.trim() || undefined,
          status,
          returnToShop,
          notes: routeNotes.trim() || undefined,
          stops: stops.map((s) => ({ partyCode: s.partyCode, note: s.note.trim() || undefined })),
        }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string; route?: DeliveryRoute };
      if (!res.ok || !json.ok || !json.route) {
        setBanner({ tone: "error", text: json.error || "Could not save delivery route." });
        return;
      }
      const saved = json.route;
      setRoutes((prev) => [saved, ...prev.filter((r) => r.id !== saved.id)]);
      setEditingId(saved.id);
      setBanner({
        tone: "ok",
        text: editingId ? `Route "${saved.name}" updated.` : `Route "${saved.name}" created and saved to JSON.`,
      });
    } catch {
      setBanner({ tone: "error", text: "Network error while saving route." });
    } finally {
      setSavingRoute(false);
    }
  };

  const handleDeleteRoute = async (route: DeliveryRoute) => {
    if (!window.confirm(`Delete delivery route "${route.name}"? This cannot be undone.`)) return;
    setDeletingRouteId(route.id);
    setBanner(null);
    try {
      const res = await fetch(`/api/routes?id=${encodeURIComponent(route.id)}`, { method: "DELETE" });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        setBanner({ tone: "error", text: json.error || "Could not delete route." });
        return;
      }
      const next = routes.filter((r) => r.id !== route.id);
      setRoutes(next);
      if (editingId === route.id) {
        if (next.length > 0) loadRoute(next[0]);
        else startNewRoute();
      }
      setBanner({ tone: "ok", text: `Deleted route "${route.name}".` });
    } catch {
      setBanner({ tone: "error", text: "Network error while deleting route." });
    } finally {
      setDeletingRouteId(null);
    }
  };

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(googleMapsUrl);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2200);
    } catch {
      setBanner({ tone: "error", text: "Could not copy link automatically. Use Open in Google Maps instead." });
    }
  };

  const openCustomerPinModal = (partyCode: number) => {
    const cust = customerMap.get(partyCode);
    const existing = locationMap.get(partyCode) ?? null;
    setModalState({
      open: true,
      mode: "customer",
      customer: {
        partyCode,
        partyName: cust?.name || existing?.partyName || `Customer #${partyCode}`,
        town: cust?.town ?? undefined,
        address: cust?.address ?? undefined,
        phone: cust?.mobile ?? undefined,
        existing,
      },
    });
  };

  const openShopPinModal = () => {
    setModalState({ open: true, mode: "shop", customer: null });
  };

  const handleSavedCustomer = (loc: CustomerLocation) => {
    setLocations((prev) =>
      [...prev.filter((x) => x.partyCode !== loc.partyCode), loc].sort((a, b) => a.partyName.localeCompare(b.partyName)),
    );
    setBanner({ tone: "ok", text: `Saved GPS location for ${loc.partyName}.` });
  };

  const handleDeletedCustomer = (partyCode: number) => {
    setLocations((prev) => prev.filter((x) => x.partyCode !== partyCode));
    setBanner({ tone: "ok", text: "Removed saved customer location." });
  };

  const handleSavedShop = (nextShop: ShopLocationConfig) => {
    setShop(nextShop);
    setBanner({ tone: "ok", text: `Shop HQ Start & End location updated (${nextShop.lat}, ${nextShop.lng}).` });
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Monsoon Slate Route Command Hero */}
      <header className="dash-hero p-5 sm:p-6">
        <div className="dash-rim-beam" aria-hidden />
        <div className="dash-hero-grid" aria-hidden />
        <div className="dash-hero-aura" aria-hidden />

        <div className="relative z-10 flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div className="min-w-0">
            <div className="mb-2.5 inline-flex items-center gap-2 rounded-full border border-white/12 bg-white/[0.07] px-3 py-1 text-[0.72rem] font-medium text-[#d7ebe0]">
              <span className="dev-beacon text-[#7fe0a5]" aria-hidden />
              Google Maps Route Planner &middot; Start &amp; End at{" "}
              <strong className="font-semibold text-white">{shop.name}</strong>
            </div>
            <h1 className="font-display text-[1.7rem] font-bold leading-tight tracking-tight text-white md:text-[2rem]">
              Delivery Routes &amp; Customer Locations
            </h1>
            <p className="mt-1.5 max-w-[66ch] text-sm leading-relaxed text-[#bdd0c9]">
              Pin customer GPS coordinates in JSON, organize daily delivery routes, optimize stop order, and open full turn-by-turn Google Maps loops from our shop and back.
            </p>
          </div>

          <div className="no-print flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={startNewRoute}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-brand px-3.5 text-xs font-semibold text-white shadow-sm transition-opacity hover:opacity-90"
            >
              <Plus size={15} aria-hidden />
              New Route
            </button>
            {isAdmin && (
              <button
                type="button"
                onClick={openShopPinModal}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-white/16 bg-white/[0.08] px-3 text-xs font-semibold text-white transition-colors hover:bg-white/16"
              >
                <Building2 size={14} className="text-[#ffd07a]" aria-hidden />
                Edit Shop Pin
              </button>
            )}
          </div>
        </div>

        {/* Telemetry Strip + Navigation Tabs */}
        <div className="relative z-10 mt-5 flex flex-col gap-3 border-t border-white/10 pt-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="no-print flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Routes workspace views">
            {(
              [
                ["planner", "Route Planner & Map", Route, routes.length],
                ["dispatch", "Dispatch & Van Load", Truck, initialDispatches.length],
                ["locations", "Customer Locations", MapPinned, locations.length],
                ["shop", "Shop Start / End Pin", Building2, null],
              ] as const
            ).map(([key, label, Icon, count]) => {
              const active = tab === key;
              return (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setTab(key)}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-all ${
                    active
                      ? "border-[#7fe0a5]/55 bg-[#1f6b47] text-white shadow-xs"
                      : "border-white/14 bg-white/[0.06] text-[#d5e7de] hover:bg-white/[0.12] hover:text-white"
                  }`}
                >
                  <Icon size={13} aria-hidden />
                  <span>{label}</span>
                  {count !== null && (
                    <span className="tnum rounded-full bg-white/15 px-1.5 py-0.25 text-[0.65rem] font-bold text-white">
                      {int(count)}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs text-[#c7dbd2]">
            <span className="tnum">
              <strong className="font-semibold text-white">{int(locations.length)}</strong> / {int(customers.length)} customers pinned
            </span>
            <span className="text-white/25" aria-hidden>&middot;</span>
            <span className="tnum font-mono text-[0.72rem] text-[#a9d986]">
              Shop: {shop.lat.toFixed(4)}, {shop.lng.toFixed(4)}
            </span>
          </div>
        </div>
      </header>

      {banner && (
        <div
          role={banner.tone === "error" ? "alert" : "status"}
          className={`no-print flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs font-medium ${
            banner.tone === "error"
              ? "border-danger/35 bg-danger-soft text-danger"
              : "border-brand/35 bg-brand-soft/65 text-brand-strong"
          }`}
        >
          <span>{banner.text}</span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            aria-label="Dismiss message"
            className="grid size-6 shrink-0 place-items-center rounded hover:bg-black/10"
          >
            <X size={13} aria-hidden />
          </button>
        </div>
      )}

      {/* ==================== TAB 1: ROUTE PLANNER & GOOGLE MAPS ==================== */}
      {tab === "planner" && (
        <div className="grid gap-5 xl:grid-cols-12">
          {/* Left Column: Saved Routes + Route Builder CRUD */}
          <div className="flex min-w-0 flex-col gap-5 xl:col-span-6">
            {/* Saved Routes List */}
            <section className="no-print overflow-hidden rounded-2xl border border-rule bg-surface shadow-2xs">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rule px-4 py-3">
                <div className="flex items-center gap-2">
                  <span className="grid size-7 place-items-center rounded-lg bg-brand-soft text-brand-strong">
                    <Route size={15} aria-hidden />
                  </span>
                  <h2 className="font-display text-sm font-bold text-ink">Saved Delivery Routes</h2>
                  <span className="tnum rounded-full bg-sunken px-2 py-0.5 text-[0.7rem] font-semibold text-ink-3">
                    {int(routes.length)}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={startNewRoute}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-brand/35 bg-brand-soft/60 px-2.5 text-xs font-semibold text-brand-strong hover:bg-brand hover:text-white"
                >
                  <Plus size={13} aria-hidden />
                  New route
                </button>
              </div>

              {routes.length > 0 ? (
                <ul className="max-h-60 divide-y divide-rule/80 overflow-y-auto">
                  {routes.map((r) => {
                    const active = editingId === r.id;
                    const pinnedInRoute = r.stops
                      .map((s) => locationMap.get(s.partyCode))
                      .filter((l): l is CustomerLocation => Boolean(l));
                    const m = estimateRouteMetrics(shop, pinnedInRoute, r.returnToShop);
                    return (
                      <li
                        key={r.id}
                        className={`flex items-center justify-between gap-3 px-4 py-2.5 transition-colors ${
                          active ? "bg-brand-soft/40" : "hover:bg-canvas/70"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => loadRoute(r)}
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate text-sm font-semibold text-ink">{r.name}</span>
                            {r.code && (
                              <span className="rounded bg-sunken px-1.5 py-0.5 font-mono text-[0.66rem] font-semibold text-ink-2">
                                {r.code}
                              </span>
                            )}
                            <span
                              className={`rounded-full px-2 py-0.25 text-[0.65rem] font-semibold capitalize ${
                                r.status === "active"
                                  ? "bg-brand-soft text-brand-strong"
                                  : r.status === "draft"
                                    ? "bg-coconut-soft text-coconut-ink"
                                    : "bg-sunken text-ink-3"
                              }`}
                            >
                              {r.status}
                            </span>
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-ink-3">
                            <span className="tnum">
                              {r.stops.length} stop{r.stops.length === 1 ? "" : "s"}
                            </span>
                            {m.totalRoadKm > 0 && <span className="tnum">~{m.totalRoadKm} km</span>}
                            {r.dayOfWeek && <span>{r.dayOfWeek}</span>}
                            {r.driver && <span>Driver: {r.driver}</span>}
                          </div>
                        </button>
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() => loadRoute(r)}
                            title="Edit & map route"
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-rule bg-surface px-2.5 text-xs font-semibold text-ink-2 hover:border-brand hover:text-brand-strong"
                          >
                            {active ? "Selected" : "Open"}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteRoute(r)}
                            disabled={deletingRouteId === r.id}
                            aria-label={`Delete route ${r.name}`}
                            className="grid size-8 place-items-center rounded-lg text-ink-3 hover:bg-danger-soft hover:text-danger disabled:opacity-50"
                          >
                            {deletingRouteId === r.id ? (
                              <Loader2 size={14} className="animate-spin" aria-hidden />
                            ) : (
                              <Trash2 size={14} aria-hidden />
                            )}
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <div className="px-4 py-6 text-center text-xs text-ink-3">
                  No saved routes yet. Select customers below and click <b>Save Route</b> to build your first Google Maps delivery loop.
                </div>
              )}
            </section>

            {/* Route Editor & Customer Multi-Selector */}
            <form onSubmit={handleSaveRoute} className="no-print overflow-hidden rounded-2xl border border-rule bg-surface shadow-2xs">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rule px-4 py-3">
                <div>
                  <h2 className="font-display text-sm font-bold text-ink">
                    {editingId ? "Edit Delivery Route" : "Build New Delivery Route"}
                  </h2>
                  <p className="text-xs text-ink-3">
                    Starts and ends at <b>{shop.name}</b> — add customers in visit order or auto-optimize.
                  </p>
                </div>
                {editingId && (
                  <button
                    type="button"
                    onClick={duplicateCurrentRoute}
                    className="inline-flex h-7 items-center gap-1 rounded-lg border border-rule bg-canvas px-2 text-xs font-semibold text-ink-2 hover:border-brand hover:text-brand-strong"
                  >
                    <Copy size={12} aria-hidden />
                    Duplicate
                  </button>
                )}
              </div>

              <div className="flex flex-col gap-4 p-4">
                {/* Route Metadata */}
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="flex flex-col gap-1 text-xs font-medium text-ink-3 sm:col-span-2">
                    Route name
                    <input
                      type="text"
                      required
                      maxLength={120}
                      value={routeName}
                      onChange={(e) => setRouteName(e.target.value)}
                      placeholder="e.g. Monday Dambulla – Kekirawa Agro Run"
                      className="field-input w-full"
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-xs font-medium text-ink-3">
                    Route code (optional)
                    <input
                      type="text"
                      maxLength={24}
                      value={routeCode}
                      onChange={(e) => setRouteCode(e.target.value)}
                      placeholder="e.g. RT-01"
                      className="field-input w-full font-mono"
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-xs font-medium text-ink-3">
                    Schedule / Day
                    <select value={dayOfWeek} onChange={(e) => setDayOfWeek(e.target.value)} className="field-input w-full">
                      <option value="">Flexible / Any day</option>
                      {DAYS.filter(Boolean).map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="flex flex-col gap-1 text-xs font-medium text-ink-3">
                    Driver / Rep
                    <input
                      type="text"
                      maxLength={80}
                      value={driver}
                      onChange={(e) => setDriver(e.target.value)}
                      placeholder="e.g. Kamal"
                      className="field-input w-full"
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-xs font-medium text-ink-3">
                    Vehicle no.
                    <input
                      type="text"
                      maxLength={32}
                      value={vehicleNo}
                      onChange={(e) => setVehicleNo(e.target.value)}
                      placeholder="e.g. WP LA-4821"
                      className="field-input w-full"
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-xs font-medium text-ink-3">
                    Status
                    <select
                      value={status}
                      onChange={(e) => setStatus(e.target.value as RouteStatus)}
                      className="field-input w-full"
                    >
                      <option value="active">Active</option>
                      <option value="draft">Draft</option>
                      <option value="archived">Archived</option>
                    </select>
                  </label>
                  <label className="flex items-center gap-2.5 self-end rounded-lg border border-brand/30 bg-brand-soft/35 px-3 py-2 text-xs font-semibold text-brand-strong">
                    <input
                      type="checkbox"
                      checked={returnToShop}
                      onChange={(e) => setReturnToShop(e.target.checked)}
                      className="h-4 w-4 accent-brand"
                    />
                    <span>Return to our shop at end (loop)</span>
                  </label>
                </div>

                {/* Customer Multi-Select Search Box */}
                <div className="rounded-xl border border-rule bg-canvas/70 p-3">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-ink">Select customers to add to route</span>
                    <label className="inline-flex items-center gap-1.5 text-[0.72rem] text-ink-2">
                      <input
                        type="checkbox"
                        checked={pickerPinnedOnly}
                        onChange={(e) => setPickerPinnedOnly(e.target.checked)}
                        className="h-3.5 w-3.5 accent-brand"
                      />
                      Pinned GPS only
                    </label>
                  </div>
                  <div className="relative">
                    <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" aria-hidden />
                    <input
                      type="search"
                      value={pickerQuery}
                      onChange={(e) => setPickerQuery(e.target.value)}
                      placeholder="Search customer name, town, phone or code..."
                      className="field-input w-full pl-8"
                    />
                  </div>
                  <ul className="mt-2 max-h-48 divide-y divide-rule/70 overflow-y-auto rounded-lg border border-rule bg-surface">
                    {pickerResults.length > 0 ? (
                      pickerResults.map((c) => {
                        const loc = locationMap.get(c.code);
                        const added = selectedCodes.has(c.code);
                        const kmFromShop = loc ? roadKm(shop, loc) : null;
                        return (
                          <li key={c.code} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span className="truncate font-semibold text-ink">{c.name}</span>
                                {loc ? (
                                  <span className="shrink-0 rounded-full bg-brand-soft px-1.5 py-0.25 text-[0.64rem] font-semibold text-brand-strong">
                                    Pinned{kmFromShop !== null ? ` · ~${kmFromShop} km` : ""}
                                  </span>
                                ) : (
                                  <span className="shrink-0 rounded-full bg-coconut-soft px-1.5 py-0.25 text-[0.64rem] font-semibold text-coconut-ink">
                                    No GPS pin
                                  </span>
                                )}
                              </div>
                              <div className="truncate text-[0.7rem] text-ink-3">
                                {loc?.town || c.town || "No town"}
                                {loc?.phone || c.mobile ? ` · ${loc?.phone || c.mobile}` : ""}
                              </div>
                            </div>
                            <div className="flex shrink-0 items-center gap-1">
                              {!loc && (
                                <button
                                  type="button"
                                  onClick={() => openCustomerPinModal(c.code)}
                                  className="inline-flex h-7 items-center gap-1 rounded-md border border-coconut/40 bg-coconut-soft/60 px-2 text-[0.7rem] font-semibold text-coconut-ink hover:bg-coconut hover:text-white"
                                >
                                  <MapPin size={11} aria-hidden />
                                  Pin
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => (added ? removeStop(c.code) : addStop(c.code))}
                                className={`inline-flex h-7 items-center gap-1 rounded-md px-2.5 text-[0.7rem] font-semibold transition-colors ${
                                  added
                                    ? "border border-brand/35 bg-brand-soft text-brand-strong hover:bg-danger-soft hover:text-danger"
                                    : "bg-slate text-white hover:bg-brand"
                                }`}
                              >
                                {added ? (
                                  <>
                                    <Check size={11} aria-hidden />
                                    Added
                                  </>
                                ) : (
                                  <>
                                    <Plus size={11} aria-hidden />
                                    Add
                                  </>
                                )}
                              </button>
                            </div>
                          </li>
                        );
                      })
                    ) : (
                      <li className="px-3 py-4 text-center text-xs text-ink-3">No matching customers found.</li>
                    )}
                  </ul>
                </div>

                {/* Ordered Stop Sequence (Start: Shop -> Stops -> End: Shop) */}
                <div className="flex flex-col gap-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold text-ink">
                      Stop Sequence ({stops.length} customer{stops.length === 1 ? "" : "s"})
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={handleOptimize}
                        disabled={mappedStops.length < 3}
                        className="inline-flex h-7 items-center gap-1 rounded-lg border border-brand/35 bg-brand-soft/60 px-2.5 text-[0.72rem] font-semibold text-brand-strong transition-colors hover:bg-brand hover:text-white disabled:opacity-45"
                        title="Automatically reorder stops into the shortest round-trip from our shop"
                      >
                        <Sparkles size={12} aria-hidden />
                        Auto-optimize order
                      </button>
                      {stops.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setStops([])}
                          className="inline-flex h-7 items-center gap-1 rounded-lg border border-rule bg-surface px-2 text-[0.72rem] font-medium text-ink-3 hover:border-danger/40 hover:text-danger"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Fixed START Point: Our Shop */}
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-brand/35 bg-brand-soft/45 px-3 py-2 text-xs">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="grid size-6 shrink-0 place-items-center rounded-full bg-brand text-[0.65rem] font-extrabold text-white">
                        S
                      </span>
                      <div className="min-w-0">
                        <div className="truncate font-bold text-brand-strong">START · {shop.name}</div>
                        <div className="truncate text-[0.7rem] text-ink-2">{shop.address}</div>
                      </div>
                    </div>
                    <span className="tnum shrink-0 font-mono text-[0.66rem] text-brand-strong">
                      {shop.lat.toFixed(4)}, {shop.lng.toFixed(4)}
                    </span>
                  </div>

                  {resolvedStops.length > 0 ? (
                    <ol className="flex flex-col gap-2">
                      {resolvedStops.map((s, idx) => (
                        <li
                          key={s.partyCode}
                          className={`rounded-xl border p-2.5 text-xs ${
                            s.location ? "border-rule bg-surface" : "border-coconut/50 bg-coconut-soft/35"
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex min-w-0 items-start gap-2">
                              <span className="tnum mt-0.5 grid size-6 shrink-0 place-items-center rounded-full bg-slate text-[0.7rem] font-bold text-white">
                                {idx + 1}
                              </span>
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-semibold text-ink">{s.name}</span>
                                  {s.location ? (
                                    <span className="tnum font-mono text-[0.66rem] text-ink-3">
                                      ({s.location.lat.toFixed(4)}, {s.location.lng.toFixed(4)})
                                    </span>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => openCustomerPinModal(s.partyCode)}
                                      className="inline-flex items-center gap-1 rounded-full bg-coconut px-2 py-0.25 text-[0.65rem] font-bold text-white hover:opacity-90"
                                    >
                                      <AlertTriangle size={10} aria-hidden />
                                      Pin GPS to map
                                    </button>
                                  )}
                                </div>
                                {s.town && <div className="text-[0.7rem] text-ink-3">{s.town}</div>}
                              </div>
                            </div>

                            <div className="flex shrink-0 items-center gap-0.5">
                              <button
                                type="button"
                                onClick={() => moveStop(idx, -1)}
                                disabled={idx === 0}
                                aria-label="Move stop up"
                                className="grid size-7 place-items-center rounded-md text-ink-3 hover:bg-sunken hover:text-ink disabled:opacity-30"
                              >
                                <ArrowUp size={13} aria-hidden />
                              </button>
                              <button
                                type="button"
                                onClick={() => moveStop(idx, 1)}
                                disabled={idx === resolvedStops.length - 1}
                                aria-label="Move stop down"
                                className="grid size-7 place-items-center rounded-md text-ink-3 hover:bg-sunken hover:text-ink disabled:opacity-30"
                              >
                                <ArrowDown size={13} aria-hidden />
                              </button>
                              <button
                                type="button"
                                onClick={() => openCustomerPinModal(s.partyCode)}
                                aria-label={`Edit GPS pin for ${s.name}`}
                                title="Edit customer GPS location"
                                className="grid size-7 place-items-center rounded-md text-ink-3 hover:bg-brand-soft hover:text-brand-strong"
                              >
                                <Pencil size={12} aria-hidden />
                              </button>
                              <button
                                type="button"
                                onClick={() => removeStop(s.partyCode)}
                                aria-label={`Remove ${s.name} from route`}
                                className="grid size-7 place-items-center rounded-md text-ink-3 hover:bg-danger-soft hover:text-danger"
                              >
                                <X size={13} aria-hidden />
                              </button>
                            </div>
                          </div>

                          <input
                            type="text"
                            maxLength={200}
                            value={s.note}
                            onChange={(e) => updateStopNote(s.partyCode, e.target.value)}
                            placeholder="Optional stop instruction (e.g. Collect cheque, deliver 20 bags Urea)"
                            className="mt-2 h-8 w-full rounded-lg border border-rule/80 bg-canvas/70 px-2.5 text-xs text-ink placeholder:text-ink-3 focus:border-brand focus:outline-none"
                          />
                        </li>
                      ))}
                    </ol>
                  ) : (
                    <div className="rounded-xl border border-dashed border-rule bg-canvas/50 px-4 py-5 text-center text-xs text-ink-3">
                      Add one or more customers above to map the delivery route on Google Maps.
                    </div>
                  )}

                  {/* Fixed END Point: Return to Our Shop */}
                  {returnToShop && (
                    <div className="flex items-center justify-between gap-2 rounded-xl border border-brand/35 bg-brand-soft/45 px-3 py-2 text-xs">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="grid size-6 shrink-0 place-items-center rounded-full bg-brand text-[0.65rem] font-extrabold text-white">
                          E
                        </span>
                        <div className="min-w-0">
                          <div className="truncate font-bold text-brand-strong">END · Return to {shop.name}</div>
                          <div className="truncate text-[0.7rem] text-ink-2">Completes round-trip delivery loop</div>
                        </div>
                      </div>
                      <Flag size={14} className="shrink-0 text-brand-strong" aria-hidden />
                    </div>
                  )}
                </div>

                {/* Route Notes */}
                <label className="flex flex-col gap-1 text-xs font-medium text-ink-3">
                  Route notes (optional)
                  <textarea
                    rows={2}
                    maxLength={400}
                    value={routeNotes}
                    onChange={(e) => setRouteNotes(e.target.value)}
                    placeholder="e.g. Depart shop 7:30 AM, avoid town market road before 10 AM"
                    className="field-input h-auto w-full py-2"
                  />
                </label>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-rule pt-3">
                  <span className="text-[0.72rem] text-ink-3">
                    Stored in <code className="rounded bg-sunken px-1 py-0.5 text-[0.68rem]">data/delivery-routes.json</code>
                  </span>
                  <button
                    type="submit"
                    disabled={savingRoute || stops.length === 0}
                    className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-brand px-4 text-xs font-semibold text-white shadow-xs transition-opacity hover:opacity-90 disabled:opacity-50"
                  >
                    {savingRoute ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Save size={14} aria-hidden />}
                    {editingId ? "Update Route" : "Save Route"}
                  </button>
                </div>
              </div>
            </form>
          </div>

          {/* Right Column: Live Google Maps Route Preview & Turn-by-Turn Dispatch Sheet */}
          <div className="flex min-w-0 flex-col gap-5 xl:col-span-6">
            <section className="overflow-hidden rounded-2xl border border-rule bg-surface shadow-2xs xl:sticky xl:top-20">
              {/* Map Header & Google Maps Primary Actions */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-rule px-4 py-3.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <Navigation size={16} className="shrink-0 text-brand-strong" aria-hidden />
                    <h2 className="truncate font-display text-sm font-bold text-ink">
                      {routeName.trim() || "Google Maps Route Preview"}
                    </h2>
                  </div>
                  <p className="mt-0.5 text-xs text-ink-3">
                    {mappedStops.length > 0
                      ? `Start: ${shop.name} → ${mappedStops.length} stop${mappedStops.length === 1 ? "" : "s"}${returnToShop ? ` → End: ${shop.name}` : ""}`
                      : `Showing ${shop.name} — select pinned customers to draw the Google Maps route`}
                  </p>
                </div>

                <div className="no-print flex flex-wrap items-center gap-1.5">
                  <a
                    href={googleMapsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand px-3 text-xs font-semibold text-white shadow-2xs transition-opacity hover:opacity-90"
                  >
                    <Navigation size={13} aria-hidden />
                    {mappedStops.length > 0 ? `Open in Google Maps (${mappedStops.length})` : "Open Shop on Map"}
                    <ExternalLink size={12} aria-hidden />
                  </a>
                  <button
                    type="button"
                    onClick={handleCopyLink}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-rule bg-surface px-2.5 text-xs font-semibold text-ink-2 transition-colors hover:border-brand hover:text-brand-strong"
                    title="Copy Google Maps multi-stop navigation link to send to driver on WhatsApp"
                  >
                    {copiedLink ? <Check size={13} className="text-brand-strong" aria-hidden /> : <Copy size={13} aria-hidden />}
                    {copiedLink ? "Copied!" : "Driver link"}
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-rule bg-surface px-2.5 text-xs font-semibold text-ink-2 transition-colors hover:border-brand hover:text-brand-strong"
                    title="Print dispatch stop sheet"
                  >
                    <Printer size={13} aria-hidden />
                    Print
                  </button>
                </div>
              </div>

              {/* Trip Telemetry Bar */}
              <dl className="grid grid-cols-3 gap-2 border-b border-rule bg-canvas/70 px-4 py-3 text-xs">
                <div className="rounded-xl border border-rule/80 bg-surface px-3 py-2">
                  <dt className="flex items-center gap-1 text-[0.68rem] font-medium text-ink-3">
                    <MapPin size={11} className="text-brand-strong" aria-hidden />
                    Mapped stops
                  </dt>
                  <dd className="tnum mt-0.5 font-display text-base font-bold text-ink">
                    {mappedStops.length}
                    {unmappedStops.length > 0 && (
                      <span className="ml-1 text-xs font-semibold text-coconut-ink">/ {resolvedStops.length}</span>
                    )}
                  </dd>
                </div>
                <div className="rounded-xl border border-rule/80 bg-surface px-3 py-2">
                  <dt className="flex items-center gap-1 text-[0.68rem] font-medium text-ink-3">
                    <Compass size={11} className="text-credit" aria-hidden />
                    Est. road distance
                  </dt>
                  <dd className="tnum mt-0.5 font-display text-base font-bold text-ink">
                    {metrics.totalRoadKm > 0 ? `~${metrics.totalRoadKm} km` : "—"}
                  </dd>
                </div>
                <div className="rounded-xl border border-rule/80 bg-surface px-3 py-2">
                  <dt className="flex items-center gap-1 text-[0.68rem] font-medium text-ink-3">
                    <Clock size={11} className="text-coconut" aria-hidden />
                    Est. trip time
                  </dt>
                  <dd className="tnum mt-0.5 font-display text-base font-bold text-ink">
                    {metrics.estimatedMinutes > 0 ? formatDuration(metrics.estimatedMinutes) : "—"}
                  </dd>
                </div>
              </dl>

              {unmappedStops.length > 0 && (
                <div className="no-print flex flex-wrap items-center justify-between gap-2 border-b border-coconut/35 bg-coconut-soft/65 px-4 py-2.5 text-xs text-coconut-ink">
                  <span className="flex items-center gap-1.5 font-medium">
                    <AlertTriangle size={14} className="shrink-0" aria-hidden />
                    {unmappedStops.length} selected customer{unmappedStops.length === 1 ? " is" : "s are"} missing GPS pins and skipped on the map.
                  </span>
                  <button
                    type="button"
                    onClick={() => openCustomerPinModal(unmappedStops[0].partyCode)}
                    className="rounded-md bg-coconut-ink px-2.5 py-1 text-[0.7rem] font-semibold text-white hover:opacity-90"
                  >
                    Pin {unmappedStops[0].name}
                  </button>
                </div>
              )}

              {mappedStops.length > MAX_EMBED_STOPS && (
                <div className="no-print border-b border-brand/25 bg-brand-soft/45 px-4 py-2 text-xs text-brand-strong">
                  Embedded map preview shows the first {MAX_EMBED_STOPS} stops. Click <b>Open in Google Maps ({mappedStops.length})</b> above for the complete turn-by-turn route.
                </div>
              )}

              {/* Embedded Live Google Maps Iframe */}
              <div className="no-print relative bg-sunken">
                <iframe
                  key={googleEmbedUrl}
                  title="Google Maps delivery route"
                  src={googleEmbedUrl}
                  loading="lazy"
                  referrerPolicy="no-referrer-when-downgrade"
                  className="h-[22rem] w-full border-0 sm:h-[25rem]"
                />
              </div>

              {/* Dispatch Itinerary (Also Prints Cleanly!) */}
              <div className="border-t border-rule p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-display text-xs font-bold uppercase tracking-wider text-ink-3">
                    Dispatch Itinerary · Shop to Shop
                  </h3>
                  {(dayOfWeek || driver || vehicleNo) && (
                    <div className="flex flex-wrap items-center gap-2 text-xs text-ink-2">
                      {dayOfWeek && (
                        <span className="inline-flex items-center gap-1">
                          <CalendarDays size={12} className="text-ink-3" aria-hidden />
                          {dayOfWeek}
                        </span>
                      )}
                      {driver && <span>Driver: {driver}</span>}
                      {vehicleNo && (
                        <span className="inline-flex items-center gap-1 font-mono font-semibold">
                          <Truck size={12} className="text-ink-3" aria-hidden />
                          {vehicleNo}
                        </span>
                      )}
                    </div>
                  )}
                </div>

                <ol className="relative space-y-2.5 pl-4 before:absolute before:bottom-3 before:left-[0.68rem] before:top-3 before:w-px before:bg-rule">
                  {/* START: Our Shop */}
                  <li className="relative flex items-start justify-between gap-2 rounded-xl border border-brand/25 bg-brand-soft/30 px-3 py-2 text-xs">
                    <span className="absolute -left-[1.08rem] top-2.5 grid size-4 place-items-center rounded-full bg-brand text-[0.55rem] font-extrabold text-white ring-2 ring-surface">
                      S
                    </span>
                    <div className="min-w-0">
                      <div className="font-bold text-brand-strong">START · {shop.name}</div>
                      <div className="text-[0.72rem] text-ink-2">{shop.address}</div>
                    </div>
                    <span className="tnum shrink-0 font-mono text-[0.68rem] text-ink-3">0.0 km</span>
                  </li>

                  {/* Mapped Customer Stops */}
                  {mappedStops.map((s, idx) => {
                    const legKm = metrics.legRoadKm[idx] ?? 0;
                    return (
                      <li
                        key={s.partyCode}
                        className="relative flex items-start justify-between gap-2 rounded-xl border border-rule bg-canvas/55 px-3 py-2.5 text-xs"
                      >
                        <span className="tnum absolute -left-[1.08rem] top-2.5 grid size-4 place-items-center rounded-full bg-slate text-[0.6rem] font-bold text-white ring-2 ring-surface">
                          {idx + 1}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Link
                              href={`/customers/${s.partyCode}`}
                              className="font-semibold text-ink hover:text-brand-strong hover:underline"
                            >
                              {s.name}
                            </Link>
                            {s.town && <span className="rounded bg-sunken px-1.5 py-0.25 text-[0.66rem] text-ink-2">{s.town}</span>}
                          </div>
                          {s.address && <div className="mt-0.5 text-[0.72rem] text-ink-3">{s.address}</div>}
                          {s.note && (
                            <div className="mt-1 rounded-md border border-coconut/30 bg-coconut-soft/50 px-2 py-0.5 text-[0.7rem] font-medium text-coconut-ink">
                              Note: {s.note}
                            </div>
                          )}
                          <div className="no-print mt-1.5 flex flex-wrap items-center gap-3 text-[0.7rem]">
                            {s.phone && (
                              <a
                                href={`tel:${s.phone.replace(/[^\d+]/g, "")}`}
                                className="inline-flex items-center gap-1 font-medium text-brand-strong hover:underline"
                              >
                                <Phone size={11} aria-hidden />
                                {s.phone}
                              </a>
                            )}
                            <a
                              href={buildGoogleMapsPinUrl(s.location)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 font-medium text-ink-2 hover:text-brand-strong hover:underline"
                            >
                              <MapPin size={11} aria-hidden />
                              Pin
                            </a>
                            <Link
                              href={`/customers/${s.partyCode}`}
                              className="inline-flex items-center gap-0.5 font-medium text-ink-3 hover:text-brand-strong"
                            >
                              Customer card
                              <ArrowUpRight size={11} aria-hidden />
                            </Link>
                          </div>
                        </div>
                        <span className="tnum shrink-0 font-mono text-[0.7rem] font-semibold text-ink-2">
                          +{legKm} km
                        </span>
                      </li>
                    );
                  })}

                  {/* END: Return to Our Shop */}
                  {returnToShop && mappedStops.length > 0 && (
                    <li className="relative flex items-start justify-between gap-2 rounded-xl border border-brand/25 bg-brand-soft/30 px-3 py-2 text-xs">
                      <span className="absolute -left-[1.08rem] top-2.5 grid size-4 place-items-center rounded-full bg-brand text-[0.55rem] font-extrabold text-white ring-2 ring-surface">
                        E
                      </span>
                      <div className="min-w-0">
                        <div className="font-bold text-brand-strong">END · Return to {shop.name}</div>
                        <div className="text-[0.72rem] text-ink-2">Total estimated loop: ~{metrics.totalRoadKm} km</div>
                      </div>
                      <span className="tnum shrink-0 font-mono text-[0.7rem] font-semibold text-brand-strong">
                        +{metrics.legRoadKm[metrics.legRoadKm.length - 1] ?? 0} km
                      </span>
                    </li>
                  )}
                </ol>

                {routeNotes && (
                  <p className="mt-3 rounded-lg border border-rule bg-canvas px-3 py-2 text-xs text-ink-2">
                    <strong className="font-semibold text-ink">Route notes:</strong> {routeNotes}
                  </p>
                )}
              </div>
            </section>
          </div>
        </div>
      )}

      {/* ==================== TAB 2: CUSTOMER LOCATIONS DIRECTORY (CRUD) ==================== */}
      {tab === "locations" && (
        <section className="overflow-hidden rounded-2xl border border-rule bg-surface shadow-2xs">
          <div className="flex flex-col gap-3 border-b border-rule px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="font-display text-base font-bold text-ink">Customer GPS Locations Directory</h2>
              <p className="text-xs text-ink-3">
                Pin, edit, or remove GPS coordinates for any BUSY customer. Saved in{" "}
                <code className="rounded bg-sunken px-1 py-0.5 text-[0.68rem]">data/customer-locations.json</code>.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ["all", `All (${customers.length})`],
                  ["pinned", `Pinned (${locations.length})`],
                  ["missing", `Missing (${Math.max(0, customers.length - locations.length)})`],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setLocFilter(mode)}
                  className={`rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
                    locFilter === mode
                      ? "border-slate bg-slate text-white"
                      : "border-rule bg-canvas text-ink-2 hover:border-brand/40"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="border-b border-rule bg-canvas/60 px-4 py-3">
            <div className="relative max-w-md">
              <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" aria-hidden />
              <input
                type="search"
                value={locQuery}
                onChange={(e) => setLocQuery(e.target.value)}
                placeholder="Search customer name, town, address, or phone..."
                className="field-input w-full pl-9"
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="ledger text-xs">
              <thead>
                <tr>
                  <th className="text-left">Customer</th>
                  <th className="text-left">Town / Delivery Address</th>
                  <th className="text-left">GPS Coordinates</th>
                  <th className="num">From Shop</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {directoryRows.slice(0, 120).map((c) => {
                  const loc = locationMap.get(c.code);
                  const dist = loc ? roadKm(shop, loc) : null;
                  return (
                    <tr key={c.code}>
                      <td className="max-w-[15rem]">
                        <Link
                          href={`/customers/${c.code}`}
                          className="block truncate font-semibold text-ink hover:text-brand-strong hover:underline"
                        >
                          {c.name}
                        </Link>
                        <div className="text-[0.68rem] text-ink-3">
                          #{c.code}
                          {loc?.phone || c.mobile ? ` · ${loc?.phone || c.mobile}` : ""}
                        </div>
                      </td>
                      <td className="max-w-[16rem]">
                        <div className="truncate font-medium text-ink-2">{loc?.town || c.town || "—"}</div>
                        {loc?.address && <div className="truncate text-[0.7rem] text-ink-3">{loc.address}</div>}
                        {loc?.notes && <div className="truncate text-[0.68rem] text-coconut-ink">{loc.notes}</div>}
                      </td>
                      <td className="whitespace-nowrap">
                        {loc ? (
                          <a
                            href={buildGoogleMapsPinUrl(loc)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="tnum inline-flex items-center gap-1 rounded-md border border-brand/25 bg-brand-soft/45 px-2 py-0.5 font-mono text-[0.7rem] font-semibold text-brand-strong hover:bg-brand hover:text-white"
                          >
                            <MapPin size={11} aria-hidden />
                            {formatCoords(loc.lat, loc.lng)}
                          </a>
                        ) : (
                          <span className="rounded-full bg-sunken px-2 py-0.5 text-[0.68rem] font-medium text-ink-3">
                            Not pinned yet
                          </span>
                        )}
                      </td>
                      <td className="num text-ink-2">{dist !== null ? `~${dist} km` : "—"}</td>
                      <td className="whitespace-nowrap text-right">
                        <div className="inline-flex items-center gap-1.5">
                          {loc && (
                            <button
                              type="button"
                              onClick={() => {
                                addStop(c.code);
                                setTab("planner");
                              }}
                              className="inline-flex h-8 items-center gap-1 rounded-lg border border-brand/30 bg-brand-soft/50 px-2.5 text-xs font-semibold text-brand-strong hover:bg-brand hover:text-white"
                            >
                              <Plus size={12} aria-hidden />
                              Route
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openCustomerPinModal(c.code)}
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-rule bg-surface px-2.5 text-xs font-semibold text-ink-2 hover:border-brand hover:text-brand-strong"
                          >
                            {loc ? <Pencil size={12} aria-hidden /> : <MapPin size={12} aria-hidden />}
                            {loc ? "Edit" : "Pin GPS"}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {directoryRows.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-ink-3">
                      No customers match your filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {directoryRows.length > 120 && (
            <div className="border-t border-rule px-4 py-2.5 text-xs text-ink-3">
              Showing first 120 of {int(directoryRows.length)} customers — type a name or town above to narrow results.
            </div>
          )}
        </section>
      )}

      {/* ==================== TAB 3: SHOP HQ START & END POINT ==================== */}
      {tab === "shop" && (
        <section className="overflow-hidden rounded-2xl border border-rule bg-surface shadow-2xs">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-rule px-5 py-4">
            <div className="flex items-center gap-3">
              <span className="grid size-10 place-items-center rounded-xl bg-brand-soft text-brand-strong">
                <Building2 size={20} aria-hidden />
              </span>
              <div>
                <h2 className="font-display text-base font-bold text-ink">{shop.name}</h2>
                <p className="text-xs text-ink-3">
                  {shop.address || "Shop start and end depot"} &middot;{" "}
                  <span className="tnum font-mono">{formatCoords(shop.lat, shop.lng)}</span>
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <a
                href={buildGoogleMapsPinUrl(shop)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-rule bg-surface px-3 text-xs font-semibold text-ink-2 hover:border-brand hover:text-brand-strong"
              >
                Open in Google Maps
                <ExternalLink size={13} aria-hidden />
              </a>
              {isAdmin ? (
                <button
                  type="button"
                  onClick={openShopPinModal}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand px-3.5 text-xs font-semibold text-white hover:opacity-90"
                >
                  <Pencil size={13} aria-hidden />
                  Update Shop Pin
                </button>
              ) : (
                <span className="text-xs text-ink-3">Ask an administrator to edit the shop HQ pin.</span>
              )}
            </div>
          </div>

          <div className="grid gap-0 lg:grid-cols-12">
            <div className="flex flex-col justify-between gap-4 border-b border-rule p-5 lg:col-span-5 lg:border-b-0 lg:border-r">
              <div className="space-y-3 text-xs leading-relaxed text-ink-2">
                <p>
                  Every delivery route created in <b>Routes &amp; maps</b> uses this exact GPS coordinate as the{" "}
                  <strong className="text-brand-strong">Start Point (Origin)</strong> and{" "}
                  <strong className="text-brand-strong">End Point (Return Destination)</strong> in Google Maps.
                </p>
                <p>
                  To set the exact doorway of M.K.C. Trade Center, click <b>Update Shop Pin</b> and either paste your Google Maps shop link or tap <b>Use my current GPS</b> while standing at the shop.
                </p>
              </div>
              <dl className="grid grid-cols-2 gap-3 rounded-xl border border-rule bg-canvas/70 p-3 text-xs">
                <div>
                  <dt className="text-[0.68rem] text-ink-3">Latitude</dt>
                  <dd className="tnum mt-0.5 font-mono font-bold text-ink">{shop.lat.toFixed(6)}</dd>
                </div>
                <div>
                  <dt className="text-[0.68rem] text-ink-3">Longitude</dt>
                  <dd className="tnum mt-0.5 font-mono font-bold text-ink">{shop.lng.toFixed(6)}</dd>
                </div>
              </dl>
            </div>
            <div className="lg:col-span-7">
              <iframe
                title="Shop start and end pin on Google Maps"
                src={buildGoogleMapsPinEmbedUrl(shop, 16)}
                loading="lazy"
                referrerPolicy="no-referrer-when-downgrade"
                className="h-80 w-full border-0 lg:h-96"
              />
            </div>
          </div>
        </section>
      )}

      {/* ==================== TAB 1.5: LIVE DELIVERY DISPATCH & VAN LOAD ==================== */}
      {tab === "dispatch" && (
        <RouteDispatchPanel
          companyName={companyName}
          todayIso={todayIso}
          routes={routes}
          customers={customers}
          initialDispatches={initialDispatches}
        />
      )}

      {/* Location Editor Modal (Customer or Shop) */}
      <LocationEditorModal
        open={modalState.open}
        mode={modalState.mode}
        customer={modalState.customer}
        shop={shop}
        onClose={() => setModalState((prev) => ({ ...prev, open: false }))}
        onSavedCustomer={handleSavedCustomer}
        onDeletedCustomer={handleDeletedCustomer}
        onSavedShop={handleSavedShop}
      />
    </div>
  );
}
