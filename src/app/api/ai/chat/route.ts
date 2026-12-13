import type { NextRequest } from "next/server";
import { adminAllowedHere, figuresHidden, isSameOrigin, requireApiUser } from "@/lib/auth/session";
import { getSettings } from "@/lib/store";
import { AiError, apiKey } from "@/lib/ai/deepseek";
import { askBusyPosCopilot, deleteAiThread, listAiThreads, type CopilotLang } from "@/lib/ai/chat";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireApiUser("admin");
  if ("error" in auth) return auth.error;
  if (!adminAllowedHere(auth.user)) return Response.json({ error: "Admin access is disabled on this device." }, { status: 403 });
  if (figuresHidden(auth.user)) {
    return Response.json({ error: "Figures are hidden on this device. Unlock privacy mode (Ctrl+Shift+H) to use Ask BusyPos AI.", locked: true }, { status: 423 });
  }

  const [settings, key, threads] = await Promise.all([
    getSettings(),
    apiKey(),
    listAiThreads(auth.user.id),
  ]);

  return Response.json(
    {
      configured: Boolean(key),
      enabled: settings.ai.enabled,
      language: settings.ai.language,
      model: settings.ai.model,
      includeCustomerNames: settings.ai.includeCustomerNames,
      threads,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(request: NextRequest) {
  const auth = await requireApiUser("admin");
  if ("error" in auth) return auth.error;
  if (!adminAllowedHere(auth.user)) return Response.json({ error: "Admin access is disabled on this device." }, { status: 403 });
  if (!isSameOrigin(request)) return Response.json({ error: "Cross-origin request blocked." }, { status: 403 });
  if (figuresHidden(auth.user)) {
    return Response.json({ error: "Figures are hidden on this device. Unlock privacy mode first.", locked: true }, { status: 423 });
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const message = String(body.message ?? "").trim();
  const threadId = typeof body.threadId === "string" && body.threadId.trim() ? body.threadId.trim() : null;
  const language =
    body.language === "en" || body.language === "si" || body.language === "ta"
      ? (body.language as CopilotLang)
      : undefined;

  if (!message) {
    return Response.json({ error: "Type a business question first." }, { status: 400 });
  }

  try {
    const result = await askBusyPosCopilot({
      userId: auth.user.id,
      username: auth.user.username,
      threadId,
      message,
      language,
    });
    return Response.json({ ok: true, ...result }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    if (err instanceof AiError) {
      const status = err.code === "not_configured" ? 503 : err.code === "rate" ? 429 : err.code === "auth" ? 401 : 502;
      return Response.json({ error: err.message, code: err.code }, { status });
    }
    return Response.json({ error: "BusyPos AI could not answer right now. Try again shortly." }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  const auth = await requireApiUser("admin");
  if ("error" in auth) return auth.error;
  if (!adminAllowedHere(auth.user)) return Response.json({ error: "Admin access is disabled on this device." }, { status: 403 });
  if (!isSameOrigin(request)) return Response.json({ error: "Cross-origin request blocked." }, { status: 403 });

  const threadId = request.nextUrl.searchParams.get("threadId")?.trim() ?? "";
  if (!threadId) return Response.json({ error: "Missing threadId." }, { status: 400 });
  const removed = await deleteAiThread(auth.user.id, threadId);
  if (!removed) return Response.json({ error: "Conversation not found." }, { status: 404 });
  return Response.json({ ok: true, threadId }, { headers: { "Cache-Control": "no-store" } });
}
