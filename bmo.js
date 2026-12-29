import express from "express";

const app = express();
app.use(express.json());

const memory = new Map();
const activeSession = new Map();
const MAX_HISTORY = 14;
const SESSION_TTL_MS = 5 * 60 * 1000;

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

async function askGemini(threadId, userText, senderName) {
  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) return "ركّب GEMINI_API_KEY في Render عشان أسولف معك وأكمل أغاني 😉";

  const contents = [
    ...getHistory(threadId).map((m) => ({ role: m.role, parts: [{ text: m.text }] })),
    { role: "user", parts: [{ text: `${senderName}: ${userText}` }] },
  ];

  const r = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: "أنت BMO، بوت دردشة سريع وخفيف دم. سولف بلهجة المستخدم، كمل الأغاني، وجاوب مباشرة وباختصار." }],
        },
        contents,
        generationConfig: { temperature: 0.95, maxOutputTokens: 320 },
      }),
    }
  );

  if (!r.ok) {
    const errBody = await r.text();
    console.error("GEMINI_FAIL:", r.status, errBody);
    return `تشويش (${r.status})`;
  }

  const data = await r.json();
  const reply = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("").trim() || "هلا، معك.";
  pushHistory(threadId, "user", `${senderName}: ${userText}`);
  pushHistory(threadId, "model", reply);
  return reply;
}

app.post("/webhook", async (req, res) => {
  const p = req.body || {};
  const text = (p?.message?.content || p?.message?.text || p?.text || p?.content || "").trim();
  const threadId = String(p?.threadId || p?.chat_id || p?.message?.chat_id || p?.room_id || p?.channel_id || "");
  const senderUid = String(p?.author?.uid || "");
  const senderName = p?.author?.nickname || "صديق";
  const botUid = String(process.env.BOT_UID || "");
  const isBot = Boolean(p?.sender?.is_bot || p?.from_bot || p?.author?.bot || (botUid && senderUid === botUid));

  if (!text || isBot || !threadId) return res.status(200).json({ ok: true });
  if (/^(اسكت|خلاص بيمو|باي بيمو|stop bmo)$/i.test(text)) return clearSession(threadId, senderUid), res.status(200).json({ ok: true });

  if (!/(^|\s)(بيمو|bmo)(\s|$|[!?.،*])/i.test(text) && !hasSession(threadId, senderUid)) {
    return res.status(200).json({ ok: true });
  }

  touchSession(threadId, senderUid);
  const cleanText = text.replace(/^[*!?.]?(بيمو|bmo)\b[:،,\s-]*/i, "").trim() || text;
  const reply = await askGemini(threadId, cleanText, senderName);

  const baseApi = (process.env.BOT_SEND_URL || "https://api.anarchyapps.org/bot-api/v1").replace(/\/+$/, "").replace(/\/threads\/.*$/, "");
  if (process.env.BOT_TOKEN) {
    await fetch(`${baseApi}/threads/${encodeURIComponent(threadId)}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bot ${process.env.BOT_TOKEN}` },
      body: JSON.stringify({ content: reply }),
    }).catch((e) => console.error("BOT_SEND_ERROR:", e));
  }
  return res.status(200).json({ ok: true });
});

app.listen(process.env.PORT || 3000, () => console.log("BMO listening"));
