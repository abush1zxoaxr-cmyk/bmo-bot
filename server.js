import express from "express";

const app = express();
app.use(express.json());

const memory = new Map();
const activeSession = new Map();
const MAX_HISTORY = 14;
const SESSION_TTL_MS = 5 * 60 * 1000;

app.get("/", (req, res) => {
  res.status(200).send("BMO is alive");
});

function getHistory(threadId) {
  if (!memory.has(threadId)) memory.set(threadId, []);
  return memory.get(threadId);
}

function pushHistory(threadId, role, text) {
  const hist = getHistory(threadId);
  hist.push({ role, text });
  if (hist.length > MAX_HISTORY) hist.splice(0, hist.length - MAX_HISTORY);
}

function hasActiveSession(threadId, senderUid) {
  if (!senderUid) return false;
  const key = `${threadId}:${senderUid}`;
  const until = activeSession.get(key) || 0;
  if (Date.now() > until) {
    activeSession.delete(key);
    return false;
  }
  return true;
}

function touchSession(threadId, senderUid) {
  if (!senderUid) return;
  activeSession.set(`${threadId}:${senderUid}`, Date.now() + SESSION_TTL_MS);
}

function clearSession(threadId, senderUid) {
  if (!senderUid) return;
  activeSession.delete(`${threadId}:${senderUid}`);
}

async function askGemini(threadId, userText, senderName) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return "ركّب GEMINI_API_KEY في Render عشان أسولف معك وأكمل أغاني 😉";

  const hist = getHistory(threadId);
  const contents = [
    ...hist.map((m) => ({
      role: m.role === "user" ? "user" : "model",
      parts: [{ text: m.text }],
    })),
    {
      role: "user",
      parts: [{ text: `${senderName}: ${userText}` }],
    },
  ];

  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: {
          parts: [
            {
              text: [
                "أنت BMO، بوت دردشة حيّ وسريع البديهة في غرفة صوتية/نصية.",
                "سولف بطبيعية وخفة دم وبنفس لهجة اللي يكلمك (خليجي/عربي).",
                "إذا سألك عن أغنية أو كتب شطر: كمّل الأغنية وغنّ بأسلوب لطيف ومرتب.",
                "إذا سألك أي سؤال (عام، فلسفي، مزح، رأي): جاوب مباشرة وبدون مقدمات مملة أو قوالب جاهزة.",
                "خلّ ردودك قصيرة إلى متوسطة ومناسبة للشات، وتجنب الاعتذارات الطويلة.",
              ].join("\n"),
            },
          ],
        },
        contents,
        generationConfig: {
          temperature: 0.95,
          maxOutputTokens: 320,
        },
      }),
    }
  );
