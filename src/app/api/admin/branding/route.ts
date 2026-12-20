import { clientIp, isSameOrigin, requireApiFullLiveAdmin } from "@/lib/auth/session";
import { BRAND_LIMITS, isBrandKind, removeBrandAsset, saveBrandAsset } from "@/lib/branding";
import { logActivity } from "@/lib/store";

export const dynamic = "force-dynamic";

const NAMES = { logo: "logo", favicon: "browser tab icon" } as const;

/** Administrators only, from this site only (the session cookie alone isn't enough). */
async function guard(request: Request) {
  if (!isSameOrigin(request)) return { error: Response.json({ error: "Cross-site request refused." }, { status: 403 }) };
  return requireApiFullLiveAdmin("Confirm your password to change or delete branding assets.");
}

/** Upload a new logo or favicon: multipart form with `kind` and `file`. */
export async function POST(request: Request) {
  const auth = await guard(request);
  if ("error" in auth) return auth.error;
  const length = Number(request.headers.get("content-length") || 0);
  if (length > BRAND_LIMITS.logo.maxBytes + 64 * 1024) return Response.json({ error: "That file is too big. Use an image up to 1 MB." }, { status: 413 });

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return Response.json({ error: "The upload didn't arrive. Try again." }, { status: 400 });
  }
  const kind = form.get("kind");
  const file = form.get("file");
  if (!isBrandKind(kind)) return Response.json({ error: "Unknown image." }, { status: 400 });
  if (!(file instanceof File)) return Response.json({ error: "Choose an image file." }, { status: 400 });

  const saved = await saveBrandAsset(kind, new Uint8Array(await file.arrayBuffer()), auth.user.username);
  if ("error" in saved) return Response.json({ error: saved.error }, { status: 400 });
  await logActivity({ username: auth.user.username, action: "Changed settings", detail: `Branding: new ${NAMES[kind]} (${Math.ceil(saved.bytes / 1024)} KB)`, ip: await clientIp() });
  return Response.json({ ok: `New ${NAMES[kind]} saved.` });
}

/** Remove the uploaded logo or favicon (?kind=logo|favicon); the built-in one shows again. */
export async function DELETE(request: Request) {
  const auth = await guard(request);
  if ("error" in auth) return auth.error;
  const kind = new URL(request.url).searchParams.get("kind");
  if (!isBrandKind(kind)) return Response.json({ error: "Unknown image." }, { status: 400 });
  const removed = await removeBrandAsset(kind);
  if (removed) await logActivity({ username: auth.user.username, action: "Changed settings", detail: `Branding: removed the ${NAMES[kind]}`, ip: await clientIp() });
  return Response.json({ ok: removed ? `The ${NAMES[kind]} was removed.` : "Nothing to remove." });
}
