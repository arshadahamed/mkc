import { figuresHidden, requireApiFullUser } from "@/lib/auth/session";
import { getSettings } from "@/lib/store";
import { listItems } from "@/lib/queries/items";

export const dynamic = "force-dynamic";

/**
 * Generates a lightweight, strictly cost-free offline price snapshot for browser IndexedDB.
 * Purchase prices are NEVER included in offline snapshots regardless of user role.
 */
export async function GET() {
  const auth = await requireApiFullUser("pricelist", "Confirm your password before downloading an offline price snapshot.");
  if ("error" in auth) return auth.error;

  const settings = await getSettings();
  const policy = settings.security.offlinePriceList;
  if (policy === "off" || (policy === "admins" && auth.user.role !== "admin")) {
    return Response.json(
      { error: "Offline price list snapshots are disabled for your role in Settings." },
      { status: 403 },
    );
  }
  if (figuresHidden(auth.user)) {
    return Response.json(
      { error: "Figures are hidden on this device. Unlock privacy mode (Ctrl+Shift+H) before saving an offline snapshot.", locked: true },
      { status: 423 },
    );
  }

  const { rows } = await listItems({
    q: "",
    stock: "all",
    units: "any",
    supplier: 0,
    orderBy: "x.name ASC",
    pricedOnly: true,
    offset: 0,
    pageSize: 5000,
  });

  const items = rows.map((r) => ({
    code: r.code,
    alias: r.alias,
    name: r.name,
    nameSl: r.nameSl,
    unit: r.unit,
    altUnit: r.altUnit,
    conv: r.conv,
    salePrice: r.salePrice,
    wholesalePrice: r.wholesalePrice,
    loosePrice: r.loosePrice,
    supplier: r.supplier,
    stock: r.stock,
    deactivated: r.deactivated,
    blocked: r.blocked,
  }));

  return Response.json(
    {
      companyName: settings.companyName,
      capturedAt: new Date().toISOString(),
      itemCount: items.length,
      items,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
