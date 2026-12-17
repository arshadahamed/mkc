import "server-only";
import { promises as fs } from "node:fs";
import { randomUUID } from "node:crypto";
import { dataPath, getSettings, updateSettings, type BrandAsset, type Branding } from "@/lib/store";

/**
 * Logo and favicon uploaded on Settings > Branding. Kept in data/branding/ (never in the BUSY database)
 * and served at /brand/logo and /brand/favicon. Only raster images are accepted, recognised by their
 * first bytes rather than the file name, so nothing that could run script (SVG, HTML) is ever served.
 */

export type BrandKind = "logo" | "favicon";

export const BRAND_LIMITS: Record<BrandKind, { maxBytes: number; types: string[]; label: string }> = {
  logo: { maxBytes: 1024 * 1024, types: ["image/png", "image/jpeg", "image/webp"], label: "PNG, JPG or WebP up to 1 MB" },
  favicon: { maxBytes: 256 * 1024, types: ["image/png", "image/x-icon"], label: "PNG or ICO up to 256 KB" },
};

const EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/x-icon": "ico" };

export const isBrandKind = (v: unknown): v is BrandKind => v === "logo" || v === "favicon";

/** The real image type from the file's first bytes, or null when it isn't one we accept. */
export function sniffImage(b: Uint8Array): string | null {
  const at = (i: number, ...bytes: number[]) => bytes.every((x, j) => b[i + j] === x);
  if (b.length >= 8 && at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (b.length >= 3 && at(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (b.length >= 12 && at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return "image/webp";
  if (b.length >= 6 && at(0, 0x00, 0x00, 0x01, 0x00) && b[4] > 0) return "image/x-icon";
  return null;
}

const folder = () => dataPath("branding");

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

export async function saveBrandAsset(kind: BrandKind, bytes: Uint8Array, by: string): Promise<BrandAsset | { error: string }> {
  const limit = BRAND_LIMITS[kind];
  if (!bytes.length) return { error: "Choose an image file." };
  if (bytes.length > limit.maxBytes) return { error: `That file is too big. Use a ${limit.label}.` };
  const type = sniffImage(bytes);
  if (!type || !limit.types.includes(type)) return { error: `That isn't a supported image. Use a ${limit.label}.` };

  await fs.mkdir(folder(), { recursive: true });
  const file = `${kind}.${EXT[type]}`;
  const tmp = dataPath("branding", `${file}.${process.pid}.${Date.now()}.${randomUUID().slice(0, 6)}.tmp`);
  await fs.writeFile(tmp, bytes);
  await renameSafe(tmp, dataPath("branding", file));
  const asset: BrandAsset = { file, type, bytes: bytes.length, updatedAt: new Date().toISOString(), by };
  let old: BrandAsset | undefined;
  await updateSettings((s) => {
    old = s.branding[kind];
    return { ...s, branding: { ...s.branding, [kind]: asset } };
  });
  if (old && old.file !== file) await fs.rm(dataPath("branding", old.file), { force: true });
  return asset;
}

export async function removeBrandAsset(kind: BrandKind): Promise<boolean> {
  let old: BrandAsset | undefined;
  await updateSettings((s) => {
    old = s.branding[kind];
    const branding: Branding = { ...s.branding };
    delete branding[kind];
    return { ...s, branding };
  });
  if (old) await fs.rm(dataPath("branding", old.file), { force: true });
  return Boolean(old);
}

export async function readBrandAsset(kind: BrandKind): Promise<{ body: Buffer; type: string; updatedAt: string } | null> {
  const asset = (await getSettings()).branding[kind];
  // The stored name is always "<kind>.<ext>"; refuse anything else so a hand-edited settings file can't point elsewhere.
  if (!asset || !/^(logo|favicon)\.(png|jpg|webp|ico)$/.test(asset.file) || !BRAND_LIMITS[kind].types.includes(asset.type)) return null;
  try {
    return { body: await fs.readFile(dataPath("branding", asset.file)), type: asset.type, updatedAt: asset.updatedAt };
  } catch {
    return null;
  }
}

/** URL of an uploaded asset with a version, so browsers pick up a new upload at once. */
export function brandUrl(kind: BrandKind, asset?: BrandAsset): string | null {
  return asset ? `/brand/${kind}?v=${Date.parse(asset.updatedAt) || 0}` : null;
}

/** What the screens need to show the brand: names, logo and footers. */
export interface BrandView {
  company: string;
  system: string;
  /** "MKC Back Office" */
  full: string;
  tagline: string;
  logo: string | null;
  favicon: string | null;
  footer: string;
  loginFooter: string;
  printFooter: string;
}

export async function getBrand(): Promise<BrandView> {
  const { companyName, branding: b } = await getSettings();
  return {
    company: companyName,
    system: b.systemName,
    full: `${companyName} ${b.systemName}`.trim(),
    tagline: b.tagline,
    logo: brandUrl("logo", b.logo),
    favicon: brandUrl("favicon", b.favicon),
    footer: b.footer,
    loginFooter: b.loginFooter,
    printFooter: b.printFooter,
  };
}
