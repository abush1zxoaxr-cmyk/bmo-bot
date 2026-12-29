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

const SYSTEM_PROMPT = "أنت BMO، بوت دردشة سريع وخفيف دم. سولف بلهجة المستخدم، كمل الأغاني، وجاوب مباشرة وباختصار.";

async function sendToAnarchy(threadId, content, replyMessageId, eventId) {
  const token = (process.env.BOT_TOKEN || "").trim();
  if (!token) {
    console.error("SEND_SKIPPED: BOT_TOKEN missing");
    return;
  }

  const cleanContent = String(content || "").trim().slice(0, 2000);
  if (!cleanContent) return;

  const body = { content: cleanContent };
  if (replyMessageId) body.replyMessageId = String(replyMessageId);

  const headers = {
    "Content-Type": "application/json",
    Authorization: `Bot ${token}`,
  };
  if (eventId) {
    headers["Idempotency-Key"] = String(eventId).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64);
  }

  const r = await fetch(`${API_BASE}/threads/${encodeURIComponent(threadId)}/messages`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });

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

  const r = await fetch("https://openrouter.ai/api/v1/chat/completions", {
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
      temperature: 0.9,
      max_tokens: 320,
    }),
  });

  if (!r.ok) {
    console.error("OPENROUTER_FAIL:", r.status, await r.text());
    return null;
  }

  const data = await r.json();
  const reply = data?.choices?.[0]?.message?.content?.trim() || "هلا، معك.";
  pushHistory(threadId, "user", userLine);
  pushHistory(threadId, "model", reply);
  return reply;
}

async function askGroq(threadId, userText, senderName) {
  const groqKey = (process.env.GROQ_API_KEY || "").trim();
  if (!groqKey) return null;

  const hist = getHistory(threadId)
    .filter((m) => m && typeof m.text === "string" && m.text.trim())
    .map((m) => ({
      role: m.role === "model" ? "assistant" : "user",
      content: m.text.trim(),
    }));

  const userLine = `${senderName}: ${userText}`.trim();
  const messages = [{ role: "system", content: SYSTEM_PROMPT }, ...hist, { role: "user", content: userLine }];

  const r = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${groqKey}`,
    },
    body: JSON.stringify({
      model: "llama-3.3-70b-versatile",
      messages,
      temperature: 0.95,
      max_tokens: 320,
    }),
  });

  if (!r.ok) {
    console.error("GROQ_FAIL:", r.status, await r.text());
    return null;
  }

  const data = await r.json();
  const reply = data?.choices?.[0]?.message?.content?.trim() || "هلا، معك.";
  pushHistory(threadId, "user", userLine);
  pushHistory(threadId, "model", reply);
  return reply;
}

async function askReply(threadId, userText, senderName) {
  const orReply = await askOpenRouter(threadId, userText, senderName);
  if (orReply) return orReply;

  const groqReply = await askGroq(threadId, userText, senderName);
  if (groqReply) return groqReply;

  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (apiKey && apiKey.startsWith("AIza")) {
    const safeHist = getHistory(threadId)
      .filter((m) => m && typeof m.text === "string" && m.text.trim())
      .map((m) => ({
        role: m.role === "model" ? "model" : "user",
        parts: [{ text: m.text.trim() }],
      }));

    const currentMsg = { role: "user", parts: [{ text: `${senderName}: ${userText}`.trim() }] };
    const r = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
          contents: [...safeHist, currentMsg],
          generationConfig: { temperature: 0.95, maxOutputTokens: 320 },
        }),
      }
    );

    if (r.ok) {
      const data = await r.json();
      const reply =
        data?.candidates?.[0]?.content?.parts
          ?.map((p) => p.text || "")
          .join("")
          .trim() || "هلا، معك.";
      pushHistory(threadId, "user", currentMsg.parts[0].text);
      pushHistory(threadId, "model", reply);
      return reply;
    }
    console.error("GEMINI_FAIL:", r.status, await r.text());
  }

  return "ركّب OPENROUTER_API_KEY في Render عشان أرد 😉";
}

app.post("/webhook", async (req, res) => {
  const p = req.body || {};
  console.log("WEBHOOK_HIT:", JSON.stringify(p).slice(0, 500));

  const eventId = p?.eventId ? String(p.eventId) : "";
  if (eventId) {
    if (seenEvents.has(eventId)) return res.status(200).json({ ok: true, dedup: true });
    seenEvents.add(eventId);
    if (seenEvents.size > 2000) seenEvents.clear();
  }

  if (p?.type !== "message") return res.status(200).json({ ok: true, ignored: p?.type || "unknown" });

  const text = (p?.message?.content || p?.message?.text || p?.text || p?.content || "").trim();
  const threadId = String(p?.threadId || p?.chat_id || p?.message?.chat_id || p?.room_id || p?.channel_id || "");
  const messageId = p?.message?.messageId ? String(p.message.messageId) : "";
  const senderUid = String(p?.author?.uid || p?.sender?.uid || "");
  const senderName = p?.author?.nickname || p?.sender?.nickname || "صديق";
  const botUid = String(process.env.BOT_UID || "");
  const isBot = Boolean(p?.sender?.is_bot || p?.from_bot || p?.author?.bot || (botUid && senderUid === botUid));

  if (!text || !threadId || isBot) return res.status(200).json({ ok: true, skipped: "empty_or_bot" });
  if (/^(اسكت|خلاص بيمو|باي بيمو|stop bmo)$/i.test(text)) {
    clearSession(threadId, senderUid);
    return res.status(200).json({ ok: true });
  }

  if (!/(^|\s)(بيمو|bmo)(\s|$|[!?.،*])/i.test(text) && !hasSession(threadId, senderUid)) {
    return res.status(200).json({ ok: true, skipped: "no_trigger" });
  }

  // رد 200 بسرعة ثم أرسل الرد عبر Bot API
  res.status(200).json({ ok: true });

  try {
    touchSession(threadId, senderUid);
    const cleanText = text.replace(/^[*!?.]?(بيمو|bmo)\b[:،,\s-]*/i, "").trim() || text;
    const reply = await askReply(threadId, cleanText, senderName);
    console.log("BOT_REPLY:", reply);
    await sendToAnarchy(threadId, reply, messageId, eventId);
  } catch (err) {
    console.error("WEBHOOK_PROCESS_ERR:", err);
  }
});

const port = process.env.PORT || 3000;
app.listen(port, () => console.log(`BMO listening on ${port}`));
