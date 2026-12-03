import { autoRetry } from "@grammyjs/auto-retry";
import { Bot, type BotConfig, type Context } from "grammy";
import { logUpdateError } from "./core/errors.ts";
import { createNoteLinkCodec } from "./core/note-links.ts";
import {
  createAuthorizer,
  createSpecialAccess,
  type SpecialAccess,
} from "./core/permissions.ts";
import { accessCommands } from "./features/access/index.ts";
import { filterCommands } from "./features/filters/index.ts";
import { helpCommands } from "./features/help/index.ts";
import { moderationCommands } from "./features/moderation/index.ts";
import { noteCommands } from "./features/notes/index.ts";
import { systemCommands, type SystemOptions } from "./features/system/index.ts";
import { welcomeCommands } from "./features/welcome/index.ts";

export function createBot(
  token: string,
  options: SystemOptions,
  config?: BotConfig<Context>,
  specialAccess: SpecialAccess = createSpecialAccess(options.ownerId, options.repository),
): Bot {
  const bot = new Bot(token, config);
  const noteLinks = createNoteLinkCodec(token);
  const authorize = createAuthorizer(options.ownerId);
  bot.api.config.use(autoRetry({ maxRetryAttempts: 2, maxDelaySeconds: 5 }));

  bot.catch(({ error, ctx }) => logUpdateError(error, ctx));
  bot.on("message", async (ctx, next) => {
    if (ctx.chat.type === "group" || ctx.chat.type === "supergroup") {
      try {
        await options.repository.recordGroup(ctx.chat.id);
      } catch (error) {
        logUpdateError(error, ctx);
      }
    }
    await next();
  }, systemCommands(options, authorize));
  bot.use(helpCommands(options.ownerId, specialAccess.permissions));
  bot.use(welcomeCommands(options.repository, noteLinks, authorize));
  bot.use(noteCommands(options.repository, noteLinks, authorize));
  bot.use(moderationCommands(authorize));
  bot.use(accessCommands(options.repository, authorize, specialAccess));
  bot.use(filterCommands(options.repository, noteLinks, authorize));

  return bot;
}
