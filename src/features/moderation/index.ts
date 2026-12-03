import { randomBytes } from "node:crypto";
import {
  Composer,
  GrammyError,
  InlineKeyboard,
  type CommandContext,
  type Context,
  type Filter,
} from "grammy";
import { logUpdateError, replyWithCommandError } from "../../core/errors.ts";
import {
  type Authorizer,
  isGroup,
  type GroupPermission,
} from "../../core/permissions.ts";

type Command = CommandContext<Filter<Context, "message:text">>;
type Confirmation = {
  userId: number;
  chatId: number;
  messageId: number;
  expiresAt: number;
};
type PurgeMark = {
  startId: number;
  startDate: number;
  commandId: number;
  noticeId?: number;
  expiresAt: number;
};
const markDurationMs = 10 * 60_000;
const noticeDurationMs = 5000;
const confirmationPrefix = "unpinall:";
const confirmationMs = 60_000;
const ageLimitSeconds = 48 * 3600;
const purgeLimit = 1000;
const batchLimit = 100;
const deletionLimit =
  "Telegram only deletes messages under 48 hours old and may reject some service messages.";

function targetInChat(ctx: Command) {
  const target = ctx.message.reply_to_message;
  if (target && target.chat.id === ctx.chat.id && target.message_id > 0)
    return target;
}

function deletionRejected(error: unknown): boolean {
  return (
    error instanceof GrammyError &&
    error.error_code === 400 &&
    /(?:can(?:not|'t) be deleted|delete.forbidden|message to delete not found|too old)/i.test(
      error.description,
    )
  );
}

function tooOld(date: number): boolean {
  return Date.now() / 1000 - date >= ageLimitSeconds;
}

function purgePlan(
  start: number,
  end: number,
  oldestDate: number,
  extra: number[] = [],
): number[] | string {
  const outside = new Set(extra.filter((id) => id < start || id > end));
  const length = end - start + 1;
  if (length + outside.size > purgeLimit) {
    return "A purge can cover at most 1000 message IDs, including its commands and notices. Choose a shorter range.";
  }
  if (tooOld(oldestDate)) {
    return "Telegram only lets me delete messages under 48 hours old. Choose a newer message.";
  }
  return [...Array.from({ length }, (_, i) => start + i), ...outside].sort(
    (a, b) => a - b,
  );
}

async function runPurge(
  ctx: Command,
  ids: number[],
  silent = false,
): Promise<void> {
  for (let offset = 0; offset < ids.length; offset += batchLimit) {
    try {
      await ctx.deleteMessages(ids.slice(offset, offset + batchLimit));
    } catch (error) {
      logUpdateError(error, ctx);
      const reason = deletionRejected(error) ? " " + deletionLimit : "";
      await ctx.reply(
        "The purge stopped early. Some messages may already have been deleted." +
          reason,
      );
      return;
    }
  }
  if (silent) return;

  try {
    const notice = await ctx.reply("Purge complete.");
    const chatId = ctx.chat.id;
    setTimeout(async () => {
      try {
        await ctx.api.deleteMessage(chatId, notice.message_id);
      } catch (error) {
        logUpdateError(error, ctx);
      }
    }, noticeDurationMs).unref();
  } catch (error) {
    logUpdateError(error, ctx);
  }
}

export function moderationCommands(authorize: Authorizer): Composer<Context> {
  const composer = new Composer();
  const commands = composer.on("message:text");
  const confirmations = new Map<string, Confirmation>();
  const purgeMarks = new Map<string, PurgeMark>();

  function command(
    name: string,
    right: GroupPermission,
    run: (ctx: Command) => Promise<void>,
  ): void {
    commands.command(name, async (ctx) => {
      try {
        if (!isGroup(ctx.chat)) {
          await ctx.reply("Use this command in a group.");
          return;
        }

        const denial = await authorize(ctx, right);
        if (denial) {
          await ctx.reply(denial);
          return;
        }
        await run(ctx);
      } catch (error) {
        await replyWithCommandError(ctx, error);
      }
    });
  }

  command("pin", "pins", async (ctx) => {
    const mode = ctx.match.trim().toLowerCase();
    if (mode && mode !== "loud") {
      await ctx.reply("Use /pin or /pin loud.");
      return;
    }
    const target = targetInChat(ctx);
    if (!target) {
      await ctx.reply("Reply to a message to pin it.");
      return;
    }
    await ctx.pinChatMessage(target.message_id, {
      disable_notification: mode !== "loud",
    });
    await ctx.reply("Message pinned.");
  });

  command("unpin", "pins", async (ctx) => {
    if (ctx.match.trim()) {
      await ctx.reply("Use /unpin without arguments.");
      return;
    }
    const target = targetInChat(ctx);
    if (
      !target &&
      (ctx.message.reply_to_message || ctx.message.external_reply)
    ) {
      await ctx.reply("Reply to a pinned message in this group to unpin it.");
      return;
    }
    await ctx.unpinChatMessage(target?.message_id);
    await ctx.reply(target ? "Message unpinned." : "Latest pin removed.");
  });

  command("unpinall", "pins", async (ctx) => {
    if (ctx.match.trim()) {
      await ctx.reply("Use /unpinall without arguments.");
      return;
    }
    if (ctx.senderChat || !ctx.from || ctx.from.is_bot) {
      await ctx.reply(
        "Send /unpinall as yourself so I can verify your confirmation.",
      );
      return;
    }

    const data = confirmationPrefix + randomBytes(12).toString("base64url");
    const prompt = await ctx.reply("Remove all pins in this group?", {
      reply_markup: new InlineKeyboard().text("Remove all pins", data),
    });
    confirmations.set(data, {
      userId: ctx.from.id,
      chatId: ctx.chat.id,
      messageId: prompt.message_id,
      expiresAt: Date.now() + confirmationMs,
    });
    setTimeout(() => confirmations.delete(data), confirmationMs).unref();
  });

  command("del", "purges", async (ctx) => {
    if (ctx.match.trim()) {
      await ctx.reply("Use /del without arguments.");
      return;
    }
    const target = targetInChat(ctx);
    if (!target) {
      await ctx.reply("Reply to a message to delete it.");
      return;
    }
    if (tooOld(target.date)) {
      await ctx.reply(
        "Telegram only lets me delete messages under 48 hours old.",
      );
      return;
    }

    try {
      await ctx.api.deleteMessage(ctx.chat.id, target.message_id);
    } catch (error) {
      if (!deletionRejected(error)) throw error;
      logUpdateError(error, ctx);
      await ctx.reply(deletionLimit);
      return;
    }
    try {
      await ctx.deleteMessage();
    } catch (error) {
      logUpdateError(error, ctx);
      await ctx.reply(
        "I deleted the replied message but could not delete the command.",
      );
    }
  });

  function registerPurge(name: "purge" | "spurge", silent: boolean): void {
    command(name, "purges", async (ctx) => {
      if (ctx.match.trim()) {
        await ctx.reply(`Use /${name} without arguments.`);
        return;
      }
      const target = targetInChat(ctx);
      const end = ctx.message.message_id;
      if (!target || target.message_id >= end) {
        await ctx.reply("Reply to the first message to start the purge.");
        return;
      }
      const plan = purgePlan(target.message_id, end, target.date);
      if (typeof plan === "string") await ctx.reply(plan);
      else await runPurge(ctx, plan, silent);
    });
  }

  registerPurge("purge", false);
  registerPurge("spurge", true);

  async function markedTarget(ctx: Command, stage: "purgefrom" | "purgeto") {
    if (ctx.match.trim()) {
      await ctx.reply(`Use /${stage} without arguments.`);
      return;
    }
    if (ctx.senderChat || !ctx.from || ctx.from.is_bot) {
      await ctx.reply(
        `Send /${stage} as yourself so I can match your start and end.`,
      );
      return;
    }
    const target = targetInChat(ctx);
    if (!target || target.message_id >= ctx.message.message_id) {
      await ctx.reply(
        `Reply to the ${stage === "purgefrom" ? "first" : "last"} message to purge.`,
      );
      return;
    }
    return { target, key: `${ctx.chat.id}:${ctx.from.id}` };
  }

  command("purgefrom", "purges", async (ctx) => {
    const input = await markedTarget(ctx, "purgefrom");
    if (!input) return;
    const { key, target } = input;
    if (tooOld(target.date)) {
      await ctx.reply(
        "Telegram only lets me delete messages under 48 hours old. Choose a newer message.",
      );
      return;
    }

    const mark: PurgeMark = {
      startId: target.message_id,
      startDate: target.date,
      commandId: ctx.message.message_id,
      expiresAt: Date.now() + markDurationMs,
    };
    const previous = purgeMarks.get(key);
    if (previous && previous.commandId >= mark.commandId) return;

    purgeMarks.set(key, mark);
    try {
      const notice = await ctx.reply(
        "Start marked. Reply to the last message with /purgeto.",
      );
      mark.noticeId = notice.message_id;
    } catch (error) {
      if (purgeMarks.get(key) === mark) {
        if (previous && previous.expiresAt > Date.now())
          purgeMarks.set(key, previous);
        else purgeMarks.delete(key);
      }
      throw error;
    }
  });

  command("purgeto", "purges", async (ctx) => {
    const input = await markedTarget(ctx, "purgeto");
    if (!input) return;
    const { key, target } = input;
    const mark = purgeMarks.get(key);
    if (!mark) {
      await ctx.reply(
        "No start marked. Reply to the first message with /purgefrom.",
      );
      return;
    }
    if (Date.now() >= mark.expiresAt) {
      purgeMarks.delete(key);
      await ctx.reply(
        "Your start mark expired. Reply to the first message with /purgefrom again.",
      );
      return;
    }
    if (ctx.message.message_id <= mark.commandId) {
      await ctx.reply(
        "This command is older than the current start mark. Send /purgeto again.",
      );
      return;
    }
    if (!mark.noticeId) {
      await ctx.reply(
        "The start mark is still being saved. Try /purgeto again.",
      );
      return;
    }
    if (target.message_id < mark.startId) {
      await ctx.reply(
        "That message is before the marked start. Reply to a later message.",
      );
      return;
    }
    const plan = purgePlan(
      mark.startId,
      target.message_id,
      Math.min(mark.startDate, target.date),
      [mark.commandId, mark.noticeId, ctx.message.message_id],
    );
    if (typeof plan === "string") {
      await ctx.reply(plan);
      return;
    }

    purgeMarks.delete(key);
    await runPurge(ctx, plan);
  });

  composer.callbackQuery(/^unpinall:/, async (ctx) => {
    const { data, message, from } = ctx.callbackQuery;
    const pending = confirmations.get(data);

    async function answer(text?: string): Promise<void> {
      try {
        await ctx.answerCallbackQuery(text);
      } catch (error) {
        logUpdateError(error, ctx);
      }
    }

    if (!pending || Date.now() >= pending.expiresAt) {
      confirmations.delete(data);
      await answer("This confirmation expired. Run /unpinall again.");
      return;
    }
    if (
      !message ||
      !isGroup(message.chat) ||
      message.chat.id !== pending.chatId ||
      message.message_id !== pending.messageId
    ) {
      await answer("Use the confirmation button on the original message.");
      return;
    }
    if (from.id !== pending.userId) {
      await answer("Only the requester can confirm.");
      return;
    }

    // Consume the request before awaiting anything so duplicate clicks cannot unpin twice.
    confirmations.delete(data);
    let denial: string | undefined;
    try {
      denial = await authorize(ctx, "pins");
    } catch (error) {
      logUpdateError(error, ctx);
      denial = "I could not verify the pin permissions.";
    }
    await answer(denial);
    if (denial) return;

    let result: string;
    try {
      await ctx.unpinAllChatMessages();
      result = "All pins removed.";
    } catch (error) {
      logUpdateError(error, ctx);
      result = "I could not remove all pins.";
    }

    try {
      await ctx.editMessageText(result, {
        reply_markup: { inline_keyboard: [] },
      });
    } catch (error) {
      logUpdateError(error, ctx);
    }
  });

  return composer;
}
