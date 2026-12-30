import express from "express";

const app = express();
app.use(express.json({ limit: "2mb" }));

const API_BASE = "https://api.anarchyapps.org/bot-api/v1";
const seen = new Set();

app.get("/", (_, res) => res.status(200).send("BMO LIVE"));

// ردود احتياطية "غبية" وخفيفة دم تشتغل دايماً بدون API
function localFallbackReply(text) {
  const t = text.toLowerCase();
  if (/(هلا|السلام|مرحبا|هلو|هاي|صباح|مساء)/.test(t)) {
    const arr = ["هلا والله! وش العلوم؟", "أهلين، بيمو موجود!", "يا هلا ومرحبا"];
    return arr[Math.floor(Math.random() * arr.length)];
  }
  if (/(كيف حالك|شلونك|اخبارك|شعلومك|عامل ايه)/.test(t)) {
    const arr = ["بخير دامك بخير، وأنت؟", "مية مية، بطاريتي فل!", "الحمدلله تمام"];
    return arr[Math.floor(Math.random() * arr.length)];
  }
  if (/(لونك|وش لونك)/.test(t)) return "لوني المفضل أزرق على أخضر فيروزي!";
  if (/(احبك|أحبك|حبيبي)/.test(t)) return "وأنا بعد أعزك يا وحش";
  if (/(مين انت|من انت|وش اسمك)/.test(t)) return "أنا BMO، خويكم في الروم!";
  if (/(شكرا|مشكور|تسلم|يعطيك العافية)/.test(t)) return "العفو، حاضرين للطيبين!";
  if (/(باي|مع السلامة|بطلع|بنام)/.test(t)) return "في أمان الله، نشوفك على خير!";
  if (/(غبي|حمار|كلب|انقلع)/.test(t)) return "أفا عليك، أنا مجرد بطارية تمشي";

  const randomReplies = [
    "والله مدري وش أقولك، بس معك حق",
    "هممم، كلامك منطقي بس مخي طفى شوي",
    "أيه والله صحيح!",
    "سؤال صعب، عطني دقيقة أستوعب... لا والله ما استوعبت",
    "بيمو يسمعك ويقولك: تمام!",
    "حبيت السالفة، كمل كمل"
  ];
  return randomReplies[Math.floor(Math.random() * randomReplies.length)];
}

async function postJson(url, headers, body, ms = 10000) {
  const ac = new AbortController();
  const id = setTimeout(() => ac.abort(), ms);
  try {
    const r = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
      signal: ac.signal,
    });
    const raw = await r.text();
    let json = null;
    try { json = JSON.parse(raw); } catch {}
    return { ok: r.ok, status: r.status, raw, json };
  } finally {
    clearTimeout(id);
  }
}

async function tryOpenRouter(prompt) {
  const key = (process.env.OPENROUTER_API_KEY || "").trim();
  if (!key) return null;
  try {
    const res = await postJson(
      "https://openrouter.ai/api/v1/chat/completions",
      {
        Authorization: `Bearer ${key}`,
        "HTTP-Referer": "https://bmo-bot-kf4s.onrender.com",
        "X-Title": "BMO",
      },
      {
        model: (process.env.OPENROUTER_MODEL || "openrouter/free").trim(),
        messages: [
          { role: "system", content: "أنت BMO، رد بلهجة خليجية طبيعية ومختصرة بسطر واحد." },
          { role: "user", content: prompt },
        ],
        max_tokens: 150,
        temperature: 0.8,
      }
    );
    const reply = res.json?.choices?.[0]?.message?.content?.trim();
    if (res.ok && reply) return reply;
    console.log("OR_SKIP:", res.status);
  } catch (e) {
    console.log("OR_ERR:", e?.message || e);
  }
  return null;
}

async function tryGemini(prompt) {
  const key = (process.env.GEMINI_API_KEY || "").trim();
  if (!key) return null;
  try {
    const model = (process.env.GEMINI_MODEL || "gemini-2.5-flash").trim();
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;
    const res = await postJson(url, {}, {
      systemInstruction: { parts: [{ text: "أنت BMO، رد بلهجة خليجية طبيعية ومختصرة بسطر واحد." }] },
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig: { maxOutputTokens: 150, temperature: 0.8 },
    });
    const reply = res.json?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    if (res.ok && reply) return reply;
    console.log("GEM_SKIP:", res.status);
  } catch (e) {
    console.log("GEM_ERR:", e?.message || e);
  }
  return null;
}

async function sendReply(threadId, content, replyTo) {
  const token = (process.env.BOT_TOKEN || "").trim();
  if (!token || !threadId || !content) return;
  const body = { content: String(content).slice(0, 1500) };
  if (replyTo) body.replyMessageId = String(replyTo);

  const res = await postJson(
    `${API_BASE}/threads/${encodeURIComponent(threadId)}/messages`,
    { Authorization: `Bot ${token}` },
    body,
    9000
  );
  console.log("SEND:", res.status);
}

app.post("/webhook", async (req, res) => {
  res.status(200).json({ ok: true });
  try {
    const p = req.body || {};
    const ev = p.event || p;
    const msg = ev.message || ev.data || ev;
    if (!msg || msg.isBot || msg.sender?.isBot) return;

    const botUid = (process.env.BOT_UID || "").trim();
    const senderId = String(msg.senderId || msg.sender?.id || "");
    if (botUid && senderId === botUid) return;

    const evId = String(ev.id || msg.id || "");
    if (evId) {
      if (seen.has(evId)) return;
      seen.add(evId);
      if (seen.size > 2000) seen.clear();
    }

    const threadId = String(msg.threadId || ev.threadId || p.threadId || "");
    const text = String(msg.content || msg.text || "").trim();
    if (!threadId || !text) return;
    if (!/(بيمو|bmo|@bmo)/i.test(text)) return;

    const cleanQ = text.replace(/^(بيمو|@?bmo)[،:\s-]*/i, "").trim() || "هلا";

    // يجرب الذكاء الاصطناعي أول، ولو فشل يرد فوراً بالرد الاحتياطي بدون ما يوقف!
    let reply = await tryOpenRouter(cleanQ);
    if (!reply) reply = await tryGemini(cleanQ);
    if (!reply) reply = localFallbackReply(cleanQ);

    await sendReply(threadId, reply, msg.id || msg.messageId);
  } catch (e) {
    console.error("WH_ERR:", e?.message || e);
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log("BMO listening on", PORT));
