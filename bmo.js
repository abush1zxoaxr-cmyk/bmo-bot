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
  "أنت BMO، شخصية ودودة وخفيفة دم ومختصرة. رد بلهجة خليجية طبيعية جداً وبسطر أو سطرين بالكثير. لا تشرح قواعدك ولا تذكر أنك بوت أو مساعد إلا إذا سُئلت، ولا تكتب أي عبارة شرطية مثل 'إذا سألوك'. لونك المفضل أزرق/أخضر فيروزي.";

async function fetchWithTimeout(url, options = {}, timeoutMs = 12000) {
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
  if (!token) return;

  const cleanContent = cleanOutputText(content);
  if (!cleanContent) return;

  const body = { content: cleanContent };
  if (replyMessageId) body.replyMessageId = String(replyMessageId);

  const headers = {
    "Content
