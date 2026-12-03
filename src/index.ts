import { once } from "node:events";
import type { Server } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { GrammyError } from "grammy";
import type { Update } from "grammy/types";
import manifest from "../package.json" with { type: "json" };
import { createBot } from "./bot.ts";
import { groupAdminCommands, groupCommands, ownerCommands, publicCommands } from "./core/commands.ts";
import { ConfigError, readConfig } from "./core/config.ts";
import { logError, logInfo } from "./core/logger.ts";
import { createWebhookServer } from "./core/webhook.ts";
import { createPool, PostgresRepository } from "./storage/postgres.ts";

const allowedUpdates: Array<keyof Omit<Update, "update_id">> = ["message", "callback_query", "chat_member"];

async function main(): Promise<void> {
  const config = readConfig(process.env);
  const pool = createPool(config.databaseUrl);
  pool.on("error", () => logError("Database connection failed"));
  const repository = new PostgresRepository(pool);

  let server: Server | undefined;
  let stopping = false;
  let stopped: Promise<void> = Promise.resolve();
  let restartUpdateId: number | undefined;
  const termination = new AbortController();
  const activeUpdates = new Set<Promise<void>>();

  const bot = createBot(
    config.botToken,
    {
      ownerId: config.ownerId,
      repository,
      version: manifest.version,
      restart(updateId) {
        restartUpdateId ??= updateId;
        if (config.mode === "polling") shutdown(1);
      },
    },
    { client: { timeoutSeconds: config.mode === "polling" ? 40 : 10 } },
  );
  // grammY types the polyfill's signal. Its Node HTTP client also accepts the native signal.
  const telegramSignal = termination.signal as unknown as Parameters<typeof bot.init>[0];

  async function stopPolling(): Promise<void> {
    try {
      await bot.stop();
      return;
    } catch {
      logError("Polling offset confirmation failed");
    }

    if (restartUpdateId === undefined) {
      process.exitCode = 1;
      return;
    }

    // Keep retrying the acknowledgement so a supervisor cannot replay this restart on exit.
    const signal = termination.signal;
    const offset = restartUpdateId + 1;
    while (!signal.aborted) {
      try {
        await delay(3000, undefined, { signal });
        await bot.api.getUpdates({ offset, limit: 1 }, telegramSignal);
        return;
      } catch {
        if (!signal.aborted) logError("Restart acknowledgement retry failed");
      }
    }
  }

  function closeServer(listener: Server): Promise<void> {
    return new Promise((resolve) => listener.close(() => resolve()));
  }

  function shutdown(exitCode = 0): void {
    if (exitCode) process.exitCode = exitCode;
    if (stopping) return;
    stopping = true;
    if (bot.isRunning()) {
      stopped = stopPolling();
    } else if (server?.listening) {
      stopped = closeServer(server);
    }
  }

  const onSignal = (): void => {
    termination.abort();
    shutdown();
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);

  try {
    await repository.countGroups();
    if (stopping) return;
    await bot.init(telegramSignal);
    if (stopping) return;
    await bot.api.setMyCommands(publicCommands);
    await bot.api.setMyCommands([...publicCommands, ...groupCommands], { scope: { type: "all_group_chats" } });
    await bot.api.setMyCommands([...publicCommands, ...groupCommands, ...groupAdminCommands], {
      scope: { type: "all_chat_administrators" },
    });

    // Telegram can scope the private command menu to the owner's chat after they open it.
    try {
      await bot.api.setMyCommands([...publicCommands, ...ownerCommands], {
        scope: { type: "chat", chat_id: config.ownerId },
      });
    } catch (error) {
      // The owner can still use these commands once they start a chat with the bot.
      if (!(error instanceof GrammyError) || error.error_code !== 400) throw error;
    }

    if (stopping) return;

    if (config.mode === "polling") {
      await bot.start({
        allowed_updates: allowedUpdates,
        // grammY may finish a fetched batch after stop. Single-update batches avoid replays here.
        limit: 1,
        onStart: () => logInfo("Polling started"),
      });
    } else {
      server = createWebhookServer({
        secret: config.webhookSecret,
        async handleUpdate(update) {
          const handling = bot.handleUpdate(update);
          activeUpdates.add(handling);
          try {
            await handling;
          } finally {
            activeUpdates.delete(handling);
          }
        },
        acknowledged(updateId) {
          if (updateId === restartUpdateId) shutdown(1);
        },
      });
      server.listen(config.port, "0.0.0.0");
      await once(server, "listening");
      const closed = once(server, "close");
      // Attach the rejection handler while webhook setup is still in progress.
      void closed.catch(() => {});
      if (stopping) {
        if (server.listening) stopped = closeServer(server);
      } else {
        await bot.api.setWebhook(config.webhookUrl, {
          allowed_updates: allowedUpdates,
          secret_token: config.webhookSecret,
          max_connections: 1,
        });
        if (!stopping) logInfo("Webhook started");
      }
      await closed;
    }
  } catch (error) {
    if (!termination.signal.aborted) throw error;
  } finally {
    shutdown();
    // A signal may arrive before the webhook's listen callback.
    if (server?.listening) await closeServer(server);
    await stopped;
    await Promise.allSettled(activeUpdates);
    await pool.end();
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
  }
}

try {
  await main();
} catch (error) {
  logError(error instanceof ConfigError ? error.message : "Bot startup or operation failed");
  process.exitCode = 1;
}
