import { Composer, type Context } from "grammy";
import { escapeHtml } from "../../core/command-output.ts";
import { replyWithCommandError } from "../../core/errors.ts";
import type { Authorizer } from "../../core/permissions.ts";
import type { Repository } from "../../storage/repository.ts";

export type SystemOptions = {
  ownerId: number;
  repository: Repository;
  version: string;
  restart: (updateId: number) => void;
};

function uptime(): string {
  const seconds = Math.floor(process.uptime());
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor(seconds / 3600) % 24;
  const minutes = Math.floor(seconds / 60) % 60;
  return `${days}d ${hours}h ${minutes}m ${seconds % 60}s`;
}

function copyId(id: number): string {
  return `<code>${escapeHtml(String(id))}</code>`;
}

function repliedSender(ctx: Context): string | undefined {
  const reply = ctx.message?.reply_to_message;
  if (reply) {
    if (reply.sender_chat)
      return `Replied sender chat ID: ${copyId(reply.sender_chat.id)}`;
    if (reply.from) return `Replied user ID: ${copyId(reply.from.id)}`;
    return "Replied sender ID: unavailable";
  }

  const origin = ctx.message?.external_reply?.origin;
  switch (origin?.type) {
    case "user":
      return `Replied user ID: ${copyId(origin.sender_user.id)}`;
    case "chat":
      return `Replied sender chat ID: ${copyId(origin.sender_chat.id)}`;
    case "channel":
      return `Replied sender chat ID: ${copyId(origin.chat.id)}`;
    case "hidden_user":
      return "Replied sender ID: unavailable";
  }
}

export function systemCommands(
  { repository, version, restart }: SystemOptions,
  authorize: Authorizer,
): Composer<Context> {
  const composer = new Composer();

  function command(
    name: string,
    run: (ctx: Context) => Promise<void>,
    ownerOnly = false,
  ): void {
    composer.command(name, async (ctx) => {
      try {
        const denial = ownerOnly ? await authorize(ctx, "owner") : undefined;
        if (denial) {
          await ctx.reply(denial);
        } else if (ctx.match.trim()) {
          await ctx.reply(`Use /${name} without arguments.`);
        } else {
          await run(ctx);
        }
      } catch (error) {
        await replyWithCommandError(ctx, error);
      }
    });
  }

  command("ping", async (ctx) => {
    const start = performance.now();
    await ctx.api.getMe();
    await ctx.reply(`Pong. ${Math.round(performance.now() - start)} ms`);
  });

  command("alive", async (ctx) => {
    await ctx.reply(`<b>Running</b>\nUptime: ${uptime()}`, {
      parse_mode: "HTML",
    });
  });

  command("id", async (ctx) => {
    const lines = ["<b>IDs</b>"];
    if (ctx.senderChat)
      lines.push(`Sender chat ID: ${copyId(ctx.senderChat.id)}`);
    else if (ctx.from) lines.push(`Your ID: ${copyId(ctx.from.id)}`);
    else lines.push("Your ID: unavailable");
    if (ctx.chat && ctx.chat.type !== "private")
      lines.push(`Chat ID: ${copyId(ctx.chat.id)}`);
    const sender = repliedSender(ctx);
    if (sender) lines.push(sender);
    await ctx.reply(lines.join("\n"), { parse_mode: "HTML" });
  });

  command(
    "stats",
    async (ctx) => {
      const [chats, notes, filters] = await Promise.all([
        repository.countGroups(),
        repository.countNotes(),
        repository.countFilters(),
      ]);
      const memoryMiB = (process.memoryUsage.rss() / 1024 ** 2).toFixed(1);
      await ctx.reply(
        [
          "<b>Stats</b>",
          `Uptime: ${uptime()}`,
          `Memory: ${memoryMiB} MiB RSS`,
          `Node: ${process.version}`,
          `Bot: ${escapeHtml(version)}`,
          `Chats: ${chats}`,
          `Notes: ${notes}`,
          `Filters: ${filters}`,
        ].join("\n"),
        { parse_mode: "HTML" },
      );
    },
    true,
  );

  command(
    "restart",
    async (ctx) => {
      await ctx.reply("Restarting.");
      restart(ctx.update.update_id);
    },
    true,
  );

  return composer;
}
