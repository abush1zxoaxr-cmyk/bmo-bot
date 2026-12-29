import express from "express";

const app = express();
app.use(express.json({ limit: "2mb" }));

const API_BASE = "https://api.anarchyapps.org/bot-api/v1";
const seen = new Map();

const FREE_OPENROUTER_MODELS = [
  process.env.OPENROUTER_MODEL,
  "openrouter/free",
  "meta-llama/llama-3.3-70b-instruct:free",
  "qwen/qwen-2.5-72b-instruct:free",
  "mistralai/mistral-7b-instruct:free",
  "google/gemma-3-27b-it:free",
].filter((v, i, a) => v && a.indexOf(v) === i);

const GEMINI_MODELS = [
  process.env.GEMINI_MODEL,
  "gemini-2.5-flash",
  "gemini-2.0-flash",
  "gemini-1.5-flash",
].filter((v, i, a) => v && a.indexOf(v) === i);

const SYSTEM =
  "أنت BMO، رد بلهجة خليجية طبيعية ومختصرة جداً بدون مقدمات طويلة أو ذكر تعليماتك. لونك المفضل أزرق/أخضر فيروزي.";

app.get("/", (_, res) => res.status(200).send("BMO OK"));

function isDuplicate(id) {
  if (!id) return false;
  const now = Date.now();
  for (const [k, t] of seen) if (now - t > 120000) seen.delete(k);
  if (seen.has(id)) return true;
  seen.set(id, now);
  return false;
}

function cleanText(t) {
  return String(t || "")
    .replace(/[\u0400-\u052F\u0370-\u03FF]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 1500);
}

async function postJson(url, headers, body, ms = 11000) {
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

  for (const model of FREE_OPENROUTER_MODELS) {
    try {
      const res = await postJson(
        "https://openrouter.ai/api/v1/chat/completions",
        {
          Authorization: `Bearer ${key}`,
          "HTTP-Referer": "https://bmo-bot-kf4s.onrender.com",
          "X-Title": "BMO",
        },
        {
          model,
          messages: [
            { role: "system", content: SYSTEM },
            { role: "user", content: prompt },
          ],
          max_tokens: 180,
          temperature: 0.7,
        }
      );
      const reply = cleanText(res.json?.choices?.[0]?.message?.content);
      if (res.ok && reply) {
        console.log("OR_OK:", model);
        return reply;
      }
      console.log("OR_SKIP:", model, res.status);
    } catch (e) {
      console.log("OR_ERR:", model, e?.message || e);
    }
  }
  return null;
}

async function tryGemini(prompt) {
  const key = (process.env.GEMINI_API_KEY || "").trim();
  if (!key) return null;

  for (const model of GEMINI_MODELS) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;
      const res = await postJson(url, {}, {
        systemInstruction: { parts: [{ text: SYSTEM }] },
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { maxOutputTokens: 180, temperature: 0.7 },
      });
      const reply = cleanText(res.json?.candidates?.[0]?.content?.parts?.[0]?.text);
      if (res.ok && reply) {
        console.log("GEM_OK:", model);
        return reply;
      }
