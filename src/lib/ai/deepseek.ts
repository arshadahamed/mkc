import "server-only";
import { getSettings } from "@/lib/store";
import { openSecret } from "@/lib/secrets";

/**
 * Minimal DeepSeek client (OpenAI-compatible chat completions). Runs on the server only, so the API key never
 * reaches a browser. The key comes from Settings (stored encrypted) or DEEPSEEK_API_KEY in .env.local.
 */
const ENDPOINT = "https://api.deepseek.com/chat/completions";

export class AiError extends Error {
  constructor(
    message: string,
    public readonly code: "not_configured" | "auth" | "balance" | "rate" | "timeout" | "bad_reply" | "server" = "server",
  ) {
    super(message);
  }
}

export async function apiKey(): Promise<{ key: string; source: "settings" | "env" } | null> {
  const { ai } = await getSettings();
  const saved = ai.apiKeySealed ? openSecret(ai.apiKeySealed, "ai-key") : null;
  if (saved) return { key: saved, source: "settings" };
  const env = process.env.DEEPSEEK_API_KEY?.trim();
  return env ? { key: env, source: "env" } : null;
}

/** Last four characters only, for showing which key is in use. */
export const keyHint = (key: string) => `…${key.slice(-4)}`;

export interface ChatResult {
  content: string;
  model: string;
  usage: { prompt: number; completion: number };
}

export interface ToolDefinition {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface ToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

export type ToolChatMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };

export interface ToolChatResult {
  content: string;
  toolCalls: ToolCall[];
  model: string;
  usage: { prompt: number; completion: number };
}

export async function chatWithTools(
  messages: ToolChatMessage[],
  opts: {
    model?: string;
    tools?: ToolDefinition[];
    maxTokens?: number;
    temperature?: number;
    timeoutMs?: number;
  } = {},
): Promise<ToolChatResult> {
  const k = await apiKey();
  if (!k) throw new AiError("No DeepSeek API key is set. An administrator can add one in Settings > AI insights.", "not_configured");
  // DeepSeek tool calling works reliably on deepseek-chat.
  const model = opts.model && opts.model !== "deepseek-reasoner" ? opts.model : "deepseek-chat";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 60_000);
  let res: Response;
  try {
    res = await fetch(ENDPOINT, {
      method: "POST",
      signal: controller.signal,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${k.key}` },
      body: JSON.stringify({
        model,
        messages,
        max_tokens: opts.maxTokens ?? 1400,
        temperature: opts.temperature ?? 0.3,
        ...(opts.tools && opts.tools.length > 0 ? { tools: opts.tools, tool_choice: "auto" } : {}),
        stream: false,
      }),
    });
  } catch (err) {
    if ((err as Error).name === "AbortError") throw new AiError("DeepSeek took too long to answer. Try again in a moment.", "timeout");
    throw new AiError("Couldn't reach DeepSeek. Check this computer's internet connection.", "server");
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) {
    const status = res.status;
    if (status === 401) throw new AiError("DeepSeek rejected the API key. Replace it in Settings > AI insights.", "auth");
    if (status === 402) throw new AiError("The DeepSeek account has run out of balance. Top it up at platform.deepseek.com.", "balance");
    if (status === 429) throw new AiError("DeepSeek is busy or the rate limit was reached. Try again shortly.", "rate");
    throw new AiError(`DeepSeek returned an error (${status}). Try again later.`, "server");
  }
  const body = (await res.json()) as {
    model?: string;
    choices?: { message?: { content?: string | null; tool_calls?: ToolCall[] } }[];
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };
  const msg = body.choices?.[0]?.message;
  const content = String(msg?.content ?? "");
  const toolCalls = Array.isArray(msg?.tool_calls) ? msg!.tool_calls : [];
  if (!content.trim() && toolCalls.length === 0) {
    throw new AiError("DeepSeek sent an empty answer. Try again.", "bad_reply");
  }
  return {
    content,
    toolCalls,
    model: body.model ?? model,
    usage: { prompt: body.usage?.prompt_tokens ?? 0, completion: body.usage?.completion_tokens ?? 0 },
  };
}

export async function chat(
  messages: { role: "system" | "user"; content: string }[],
  opts: { model: string; json?: boolean; maxTokens?: number; temperature?: number; timeoutMs?: number },
): Promise<ChatResult> {
  const k = await apiKey();
  if (!k) throw new AiError("No DeepSeek API key is set. An administrator can add one in Settings > AI insights.", "not_configured");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 120_000);
  let res: Response;
  try {
    res = await fetch(ENDPOINT, {
      method: "POST",
      signal: controller.signal,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${k.key}` },
      body: JSON.stringify({
        model: opts.model,
        messages,
        max_tokens: opts.maxTokens ?? 2200,
        // The reasoning model ignores temperature and doesn't take a JSON response format.
        ...(opts.model === "deepseek-chat" ? { temperature: opts.temperature ?? 0.4 } : {}),
        ...(opts.json && opts.model === "deepseek-chat" ? { response_format: { type: "json_object" } } : {}),
        stream: false,
      }),
    });
  } catch (err) {
    if ((err as Error).name === "AbortError") throw new AiError("DeepSeek took too long to answer. Try again in a minute.", "timeout");
    throw new AiError("Couldn't reach DeepSeek. Check this computer's internet connection.", "server");
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) {
    const status = res.status;
    if (status === 401) throw new AiError("DeepSeek rejected the API key. An administrator can replace it in Settings > AI insights.", "auth");
    if (status === 402) throw new AiError("The DeepSeek account has run out of balance. Top it up at platform.deepseek.com.", "balance");
    if (status === 429) throw new AiError("DeepSeek is busy or the rate limit was reached. Try again shortly.", "rate");
    throw new AiError(`DeepSeek returned an error (${status}). Try again later.`, "server");
  }
  const body = (await res.json()) as {
    model?: string;
    choices?: { message?: { content?: string } }[];
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };
  const content = body.choices?.[0]?.message?.content ?? "";
  if (!content.trim()) throw new AiError("DeepSeek sent an empty answer. Try again.", "bad_reply");
  return { content, model: body.model ?? opts.model, usage: { prompt: body.usage?.prompt_tokens ?? 0, completion: body.usage?.completion_tokens ?? 0 } };
}

/** Checks the key without spending tokens (lists the models the key can use). */
export async function checkKey(key: string): Promise<{ ok: true; models: string[] } | { ok: false; error: string }> {
  try {
    const res = await fetch("https://api.deepseek.com/models", { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(15_000) });
    if (res.status === 401) return { ok: false, error: "DeepSeek rejected this key." };
    if (!res.ok) return { ok: false, error: `DeepSeek answered with an error (${res.status}).` };
    const body = (await res.json()) as { data?: { id: string }[] };
    return { ok: true, models: (body.data ?? []).map((m) => m.id) };
  } catch {
    return { ok: false, error: "Couldn't reach DeepSeek from this computer." };
  }
}
