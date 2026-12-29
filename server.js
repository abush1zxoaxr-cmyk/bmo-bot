import express from "express";

const app = express();
app.use(express.json());

app.get("/", (req, res) => {
  res.status(200).send("BMO is alive");
});

app.post("/webhook", async (req, res) => {
  const payload = req.body || {};
  console.log("WEBHOOK_PAYLOAD:", JSON.stringify(payload));

  const text = (
    payload?.message?.content ||
    payload?.message?.text ||
    payload?.text ||
    payload?.content ||
    ""
  ).trim();

  const threadId =
    payload?.threadId ||
    payload?.chat_id ||
    payload?.message?.chat_id ||
    payload?.room_id ||
    payload?.channel_id;

  const senderUid = payload?.author?.uid;
  const botUid = process.env.BOT_UID;

  const isBot = Boolean(
    payload?.sender?.is_bot ||
    payload?.from_bot ||
    payload?.author?.bot ||
    payload?.sender?.is_bot_account ||
    (botUid && senderUid === botUid)
  );

  if (!text || isBot || !threadId) {
    return res.status(200).json({ ok: true });
  }

  const triggersBmo = /(^|\s)(بيمو|bmo)(\s|$|[!?.،])/i.test(text);
  if (!triggersBmo) {
    return res.status(200).json({ ok: true });
  }

  const reply = "هلا، سمعتك تنادي BMO 👋";
  const baseApi = (process.env.BOT_SEND_URL || "https://api.anarchyapps.org/bot-api/v1")
    .replace(/\/+$/, "")
    .replace(/\/threads\/.*$/, "");

  const sendUrl = `${baseApi}/threads/${encodeURIComponent(threadId)}/messages`;

  if (process.env.BOT_TOKEN) {
    try {
      const response = await fetch(sendUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bot ${process.env.BOT_TOKEN}`,
        },
        body: JSON.stringify({
          content: reply,
        }),
      });
      const respText = await response.text();
      console.log("BOT_SEND_RESPONSE:", response.status, respText);
    } catch (e) {
      console.error("BOT_SEND_ERROR:", e);
    }
  }

  return res.status(200).json({ ok: true });
});

const port = process.env.PORT || 3000;
app.listen(port, () => console.log("Listening on", port));
