import express from "express";

const app = express();
app.use(express.json());

const memory = new Map();
const activeSession = new Map();
const seenEvents = new Set();
const MAX_HISTORY = 14;
const SESSION_TTL_MS = 5 * 60 * 1000;
const API_BASE = "https://api.anarchyapps.org/bot-api/v1";

app.get("/", (req, res) => res.status(200).send("BMO is alive"));

const getHistory = (id) => (memory.has(id) ? memory.get(id) : (memory.set(id, []), memory.get(id)));
const pushHistory = (id, role, text) => {
  const h = getHistory(id);
  h.push({ role, text });
  if (h.length > MAX_HISTORY) h.splice(0, h.length - MAX_HISTORY);
};

const sessionKey = (t, u) => `${t}:${u}`;
const hasSession = (t, u) => {
  if (!u) return false;
  const k = sessionKey(t, u);
  if (Date.now() > (activeSession.get(k) || 0)) return activeSession.delete(k), false;
  return true;
};
const touchSession = (t, u) => u && activeSession.set(sessionKey(t, u), Date.now() + SESSION_TTL_MS);
const clearSession = (t, u) => u && activeSession.delete(sessionKey(t, u));

const SYSTEM_PROMPT =
  "أنت BMO، بوت دردشة سريع وذكي وخفيف دم. رد بالعربي/الخليجي الطبيعي فقط (لا تدخل كلمات إنجليزية عشوائية مثل again إلا لو المستخدم طلب). خلك مختصر ومباشر، وإذا سألوك عن لونك المفضل قل أزرق/أخضر فيروزي مثل شاشة BMO. لا تستخدم حروف سريالية أو يونانية عشوائية.";

async function fetchWithTimeout(url, options = {}, timeoutMs = 9000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function cleanOutputText(text) {
  let out = String(text || "").trim();
  if (!out) return "";
  out = out.replace(/[\u0400-\u052F\u1C80-\u1C8F\u2DE0-\u2DFF\uA640-\uA69F\u0370-\u03FF\u1F00-\u1FFF]/g, "");
  out = out.replace(/\s{2,}/g, " ").trim();
  return out.slice(0, 2000);
}

async function sendToAnarchy(threadId, content, replyMessageId, eventId) {
  const token = (process.env.BOT_TOKEN || "").trim();
  if (!token) {
    console.error("SEND_SKIPPED: BOT_TOKEN missing");
    return;
  }

  const cleanContent = cleanOutputText(content);
  if (!cleanContent) {
    console.warn("SEND_SKIPPED: empty reply after cleaning");
    return;
  }

  const body = { content: cleanContent };
  if (replyMessageId) body.replyMessageId = String(replyMessageId);

  const headers = {
    "Content-Type": "application/json",
    Authorization: `Bot ${token}`,
  };
  if (eventId) {
    headers["Idempotency-Key"] = String(eventId).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64);
  }

  const r = await fetchWithTimeout(
    `${API_BASE}/threads/${encodeURIComponent(threadId)}/messages`,
    {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    },
    10000
  );

  const text = await r.text();
  if (!r.ok) {
    console.error("ANARCHY_SEND_FAIL:", r.status, text);
    return;
  }
  console.log("ANARCHY_SEND_OK:", r.status, text.slice(0, 300));
}

async function askOpenRouter(threadId, userText, senderName) {
  const apiKey = (process.env.OPENROUTER_API_KEY || "").trim();
  if (!apiKey) return null;

  const hist = getHistory(threadId)
    .filter((m) => m && typeof m.text === "string" && m.text.trim())
    .map((m) => ({
      role: m.role === "model" ? "assistant" : "user",
      content: m.text.trim(),
    }));

  const userLine = `${senderName}: ${userText}`.trim();
  const messages = [{ role: "system", content: SYSTEM_PROMPT }, ...hist, { role: "user", content: userLine }];

  try {
    const r = await fetchWithTimeout(
      "https://openrouter.ai/api/v1/chat/completions",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
          "HTTP-Referer": "https://bmo-bot-kf4s.onrender.com",
          "X-Title": "BMO Bot",
        },
        body: JSON.stringify({
          model: process.env.OPENROUTER_MODEL || "openrouter/free",
          messages,
          temperature: 0.85,
          max_tokens: 260,
        }),
      },
      9000
    );

    if (!r.ok) {
      console.error("OPENROUTER_FAIL:", r.status, (await r.text()).slice(0, 300));
      return null;
    }

    const data = await r.json();
    const raw = data?.choices?.[0]?.message?.content?.trim() || "";
    const reply = cleanOutputText(raw);
    if (!reply) {
      console.warn("OPENROUTER_EMPTY:", JSON.stringify(data).slice(0, 200));
      return null;
    }
    console.log("OPENROUTER_OK:", data?.model || "unknown");
    pushHistory(threadId, "user", userLine);
    pushHistory(threadId, "model", reply);
    return reply;
  } catch (err) {
    console
