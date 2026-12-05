import express from "express";
import { startBot, stopBot, isBotRunning } from "./bot.js";

const PORT = Number.parseInt(process.env.PORT || "10000", 10);

async function startServer() {
  const app = express();

  // Render health check: Telegram long-polling bot ishga tushgan bo'lishi kerak.
  app.get("/", (_req, res) => {
    res.status(isBotRunning() ? 200 : 503).send(
      isBotRunning() ? "Telegram bot is running" : "Telegram bot is starting"
    );
  });
  app.get("/health", (_req, res) => {
    const running = isBotRunning();
    res.status(running ? 200 : 503).json({
      ok: running,
      service: "telegram-bot",
      bot: running ? "running" : "starting_or_stopped",
    });
  });

  const server = app.listen(PORT, "0.0.0.0", () => {
    console.log(`[server] Render port ${PORT} da ishga tushdi`);
  });

  startBot();

  const shutdown = async () => {
    console.log("[server] To'xtatilmoqda...");
    await stopBot();
    server.close(() => process.exit(0));
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

startServer().catch((err) => {
  console.error("[server] Xato:", err);
  process.exit(1);
});
