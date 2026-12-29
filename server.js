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
    payload?.message?.text ||
    payload?.text ||
    payload?.content ||
    ""
  ).trim();

  const chatId =
    payload?.chat_id ||
    payload?.message?.chat_id ||
    payload?.room_id ||
    payload?.channel_id;

  const isBot = Boolean(
    payload?.sender?.is_bot ||
    payload?.from_bot ||
    payload?.author?.bot ||
    payload?.sender?.is_bot_account
  );

  if (!text || isBot) {
    return res.status(200).json({ ok: true });
  }

  const triggersBmo = /(^|\s)(بيمو|bmo)(\s|$|[!?.،])/i.test(text);
  if (!triggersBmo) {
    return res.status(200).json({ ok: true });
  }

  const reply = "هلا، سمعتك تنادي BMO 👋";

  if (process.env.BOT_SEND_URL && process.env.BOT_TOKEN && chatId) {
    try {
      await fetch(process.env.BOT_SEND_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${process.env.BOT_TOKEN}`,
        },
        body: JSON.stringify({
          bot_id: "01a2c190",
          chat_id: chatId,
          text: reply,
        }),
      });
    } catch (e) {
      console.error(e);
    }
  }

  return res.status(200).json({ ok: true });
});

const port = process.env.PORT || 3000;
app.listen(port, () => console.log("Listening on", port));
