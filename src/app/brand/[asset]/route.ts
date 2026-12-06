import { isBrandKind, readBrandAsset } from "@/lib/branding";

export const dynamic = "force-dynamic";

/**
 * The uploaded logo and favicon (Settings > Branding). Public, because the sign-in page and the browser
 * tab need them before anyone signs in. Only the two stored images can be served from here.
 */
export async function GET(request: Request, ctx: RouteContext<"/brand/[asset]">) {
  const { asset } = await ctx.params;
  if (!isBrandKind(asset)) return new Response("Not found", { status: 404 });
  const file = await readBrandAsset(asset);
  if (!file) return new Response("Not found", { status: 404 });
  // Versioned links (?v=) never change content, so they can be cached for a long time.
  const versioned = new URL(request.url).searchParams.has("v");
  return new Response(new Uint8Array(file.body), {
    headers: {
      "Content-Type": file.type,
      "Content-Length": String(file.body.length),
      "Cache-Control": versioned ? "public, max-age=31536000, immutable" : "public, max-age=300",
      "Last-Modified": new Date(file.updatedAt).toUTCString(),
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Cross-Origin-Resource-Policy": "same-origin",
    },
  });
}
