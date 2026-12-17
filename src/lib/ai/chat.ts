import "server-only";
import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { getSettings, logActivity, type AiSettings } from "@/lib/store";
import { AiError, chatWithTools, type ToolChatMessage } from "./deepseek";
import { AI_COPILOT_TOOLS, TOOL_LABELS, createNameMasker, executeCopilotTool } from "./tools";

/**
 * Multi-turn "Ask BusyPos AI" Copilot orchestrator & atomic per-user thread store (`data/ai-chats.json`).
 * Strictly admin-only, read-only tool-grounded, and respects customer anonymization.
 */

export type CopilotLang = AiSettings["language"];

export interface CopilotMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  /** Anonymized message sent/received from DeepSeek when `includeCustomerNames` is off. */
  maskedContent?: string;
  toolsUsed?: string[];
  model?: string;
  createdAt: string;
}

export interface CopilotThread {
  id: string;
  userId: string;
  title: string;
  language: CopilotLang;
  /** Optional `CUST_XX -> realName` map so multi-turn follow-ups keep real names off DeepSeek. */
  maskMap?: Record<string, string>;
  messages: CopilotMessage[];
  createdAt: string;
  updatedAt: string;
}

interface ChatStoreFile {
  threads: CopilotThread[];
  dailyUsage: Record<string, number>; // `${YYYY-MM-DD}:${userId}` -> turns
}

function dataDir() {
  return process.env.APP_DATA_DIR || path.join(process.cwd(), "data");
}

function filePath() {
  return path.join(dataDir(), "ai-chats.json");
}

let writeChain: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const next = writeChain.then(fn, fn);
  writeChain = next.catch(() => undefined);
  return next;
}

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

async function readStore(): Promise<ChatStoreFile> {
  try {
    const raw = await fs.readFile(filePath(), "utf8");
    if (!raw.trim()) return { threads: [], dailyUsage: {} };
    const parsed = JSON.parse(raw) as Partial<ChatStoreFile>;
    return {
      threads: Array.isArray(parsed.threads) ? parsed.threads : [],
      dailyUsage: parsed.dailyUsage && typeof parsed.dailyUsage === "object" ? parsed.dailyUsage : {},
    };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return { threads: [], dailyUsage: {} };
    throw err;
  }
}

async function writeStore(data: ChatStoreFile) {
  await fs.mkdir(dataDir(), { recursive: true });
  const tmp = `${filePath()}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(data, null, 2), "utf8");
  await renameSafe(tmp, filePath());
}

export async function listAiThreads(userId: string): Promise<CopilotThread[]> {
  const store = await readStore();
  return store.threads
    .filter((t) => t.userId === userId)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 20);
}

export async function deleteAiThread(userId: string, threadId: string): Promise<boolean> {
  return serial(async () => {
    const store = await readStore();
    const next = store.threads.filter((t) => !(t.userId === userId && t.id === threadId));
    if (next.length === store.threads.length) return false;
    await writeStore({ ...store, threads: next });
    return true;
  });
}

function languageInstruction(lang: CopilotLang): string {
  if (lang === "si") return "Reply clearly in natural Sri Lankan Sinhala (සිංහල). Keep product codes, bill numbers, and currency (Rs.) easy to read.";
  if (lang === "ta") return "Reply clearly in natural Sri Lankan Tamil (தமிழ்). Keep product codes, bill numbers, and currency (Rs.) easy to read.";
  return "Reply clearly in concise, practical English suited to a Sri Lankan agro-inputs & hardware shop owner.";
}

export async function askBusyPosCopilot(opts: {
  userId: string;
  username: string;
  threadId?: string | null;
  message: string;
  language?: CopilotLang;
}): Promise<{
  thread: CopilotThread;
  reply: CopilotMessage;
  toolsUsed: string[];
  model: string;
  usage: { prompt: number; completion: number };
}> {
  const text = opts.message.trim().slice(0, 1200);
  if (!text) throw new AiError("Enter a question to ask BusyPos AI.", "bad_reply");

  const settings = await getSettings();
  if (!settings.ai.enabled) {
    throw new AiError("BusyPos AI is turned off in Settings → AI insights.", "not_configured");
  }
  const lang: CopilotLang = opts.language ?? settings.ai.language ?? "en";
  const today = new Date().toLocaleDateString("en-CA");
  const usageKey = `${today}:${opts.userId}`;
  const dailyCap = Math.max(20, (Number(settings.ai.maxPerDay) || 5) * 8);

  const store = await readStore();
  const usedToday = Number(store.dailyUsage[usageKey] ?? 0);
  if (usedToday >= dailyCap) {
    throw new AiError(`Daily AI copilot question limit (${dailyCap}) reached for today. Try again tomorrow.`, "rate");
  }

  const existingThread = opts.threadId
    ? store.threads.find((t) => t.id === opts.threadId && t.userId === opts.userId) ?? null
    : null;

  const allowRealNames = Boolean(settings.ai.includeCustomerNames);
  const masker = createNameMasker(allowRealNames, existingThread?.maskMap);

  const systemPrompt = [
    `You are BusyPos AI Copilot for ${settings.companyName}, an agro-inputs, fertilizer & hardware trading business in Sri Lanka (currency: LKR / Rs.).`,
    languageInstruction(lang),
    `Always ground every figure in the read-only tools provided. Never guess or invent numbers, invoice IDs, or stock counts.`,
    `Format numbers cleanly with Rs. and commas (e.g. Rs. 125,400). Use concise bullet points and mention helpful app paths like /collections, /admin/audit, /admin/data-health, /close-day, /suppliers/reorder, or /items/[code] when relevant.`,
    `If the user asks to draft a WhatsApp reminder or supplier message, write it ready to copy and send.`,
  ].join("\n");

  const maskForExternal = (raw: string) => (allowRealNames ? raw : masker.scrubKnownNames(raw));

  const historyMsgs: ToolChatMessage[] = (existingThread?.messages ?? []).slice(-8).map((m) => ({
    role: m.role,
    content: allowRealNames ? m.content : m.maskedContent ?? maskForExternal(m.content),
  }));

  const maskedUserText = maskForExternal(text);
  const messages: ToolChatMessage[] = [
    { role: "system", content: systemPrompt },
    ...historyMsgs,
    { role: "user", content: maskedUserText },
  ];

  const toolsUsedSet = new Set<string>();
  let totalPrompt = 0;
  let totalCompletion = 0;
  let finalContent = "";
  let usedModel = "deepseek-chat";

  // Up to 3 tool-call rounds so the copilot can combine multiple BUSY reports cleanly
  for (let round = 0; round < 3; round++) {
    const res = await chatWithTools(messages, {
      model: settings.ai.model,
      tools: AI_COPILOT_TOOLS,
      maxTokens: 1400,
      temperature: 0.25,
      timeoutMs: 55_000,
    });
    usedModel = res.model;
    totalPrompt += res.usage.prompt;
    totalCompletion += res.usage.completion;

    if (res.toolCalls.length === 0) {
      finalContent = res.content;
      break;
    }

    messages.push({
      role: "assistant",
      content: res.content || null,
      tool_calls: res.toolCalls,
    });

    for (const tc of res.toolCalls.slice(0, 4)) {
      const fnName = tc.function.name;
      toolsUsedSet.add(TOOL_LABELS[fnName] ?? fnName);
      let args: Record<string, unknown> = {};
      try {
        args = tc.function.arguments ? (JSON.parse(tc.function.arguments) as Record<string, unknown>) : {};
      } catch {
        args = {};
      }
      let result: unknown;
      try {
        result = await executeCopilotTool(fnName, args, masker);
      } catch {
        result = { error: "Tool lookup failed." };
      }
      messages.push({
        role: "tool",
        tool_call_id: tc.id,
        content: JSON.stringify(result).slice(0, 14_000),
      });
    }
  }

  if (!finalContent.trim()) {
    // One final synthesis turn without tools if all 3 rounds requested tools
    const synth = await chatWithTools(messages, { model: settings.ai.model, maxTokens: 1400, temperature: 0.25 });
    usedModel = synth.model;
    totalPrompt += synth.usage.prompt;
    totalCompletion += synth.usage.completion;
    finalContent = synth.content;
  }

  const maskedReplyText = finalContent.trim();
  const restoredContent = masker.restore(maskedReplyText);
  const toolsUsed = [...toolsUsedSet];
  const now = new Date().toISOString();

  const userMsg: CopilotMessage = {
    id: randomUUID(),
    role: "user",
    content: text,
    ...(allowRealNames ? {} : { maskedContent: maskedUserText }),
    createdAt: now,
  };
  const replyMsg: CopilotMessage = {
    id: randomUUID(),
    role: "assistant",
    content: restoredContent,
    ...(allowRealNames ? {} : { maskedContent: maskedReplyText }),
    toolsUsed: toolsUsed.length > 0 ? toolsUsed : undefined,
    model: usedModel,
    createdAt: new Date().toISOString(),
  };

  const mergedMaskMap = allowRealNames ? undefined : { ...masker.map };

  const savedThread = await serial(async () => {
    const latest = await readStore();
    const idx = existingThread ? latest.threads.findIndex((t) => t.id === existingThread.id && t.userId === opts.userId) : -1;
    let thread: CopilotThread;
    const threads = [...latest.threads];
    if (idx >= 0) {
      const cur = threads[idx]!;
      thread = {
        ...cur,
        language: lang,
        maskMap: mergedMaskMap ? { ...(cur.maskMap ?? {}), ...mergedMaskMap } : cur.maskMap,
        messages: [...cur.messages, userMsg, replyMsg].slice(-40),
        updatedAt: replyMsg.createdAt,
      };
      threads[idx] = thread;
    } else {
      thread = {
        id: randomUUID(),
        userId: opts.userId,
        title: text.slice(0, 70),
        language: lang,
        maskMap: mergedMaskMap,
        messages: [userMsg, replyMsg],
        createdAt: now,
        updatedAt: replyMsg.createdAt,
      };
      threads.unshift(thread);
    }

    // Keep last 40 threads across users and prune old dailyUsage keys
    const prunedUsage: Record<string, number> = {};
    for (const [k, v] of Object.entries(latest.dailyUsage)) {
      if (k.startsWith(today)) prunedUsage[k] = v;
    }
    prunedUsage[usageKey] = (prunedUsage[usageKey] ?? 0) + 1;

    await writeStore({ threads: threads.slice(0, 60), dailyUsage: prunedUsage });
    return thread;
  });

  await logActivity({
    username: opts.username,
    action: "Asked BusyPos AI Copilot",
    detail: `${text.slice(0, 80)}${toolsUsed.length ? ` [${toolsUsed.join(", ")}]` : ""}`,
    path: "/api/ai/chat",
  });

  return {
    thread: savedThread,
    reply: replyMsg,
    toolsUsed,
    model: usedModel,
    usage: { prompt: totalPrompt, completion: totalCompletion },
  };
}
