import { replyCodeList } from "../../core/command-output.ts";
import {
  Composer,
  type CommandContext,
  type Context,
  type Filter,
} from "grammy";
import { logUpdateError } from "../../core/errors.ts";
import type { NoteLinkCodec } from "../../core/note-links.ts";
import {
  isGroup,
  type Authorizer,
  type GroupChat,
} from "../../core/permissions.ts";
import {
  renderMessage,
  replyWithTemplateError,
  sendTemplate,
  templateContext,
  templateFromReply,
  validateTemplate,
} from "../../core/templates.ts";
import { parseTemplate, sliceTemplateSource } from "../../format/index.ts";
import type { Repository } from "../../storage/repository.ts";
import { longestMatch, readTrigger } from "./trigger.ts";

type FilterCommand = CommandContext<Filter<Context, "message:text">>;
const cooldownMs = 2000;

export function filterCommands(
  repository: Repository,
  links: NoteLinkCodec,
  authorize: Authorizer,
): Composer<Context> {
  const composer = new Composer();
  const commands = composer.on("message:text");
  const cooldowns = new Map<number, number>();

  function command(
    name: string,
    run: (ctx: FilterCommand, chat: GroupChat) => Promise<void>,
    admin = false,
  ) {
    commands.command(name, async (ctx) => {
      try {
        if (!isGroup(ctx.chat)) {
          await ctx.reply("Use this command in a group.");
          return;
        }
        const denial = admin
          ? await authorize(
              ctx,
              "filters",
              "Make me a group admin so I can check your permissions.",
            )
          : undefined;
        if (denial) {
          await ctx.reply(denial);
          return;
        }
        await run(ctx, ctx.chat);
      } catch (error) {
        await replyWithTemplateError(ctx, error);
      }
    });
  }

  command(
    "filter",
    async (ctx, chat) => {
      const args = readTrigger(ctx.match);
      if (!args) {
        await ctx.reply(
          "Use /filter <trigger> <reply>. Put multiword triggers in double quotes. Triggers may have up to 256 characters.",
        );
        return;
      }

      const { message } = ctx;
      const source = args.rest
        ? sliceTemplateSource(
            { text: message.text, entities: message.entities },
            message.text.length - args.rest.length,
          )
        : message.reply_to_message &&
          templateFromReply(message.reply_to_message);
      if (!source) {
        await ctx.reply(
          "Add reply text or reply to a text or media message with /filter <trigger>.",
        );
        return;
      }

      validateTemplate(
        source,
        templateContext(ctx, ctx.from ?? ctx.me, chat, links),
      );
      await repository.saveFilter(chat.id, args.trigger, source);
      await ctx.reply(`Saved filter "${args.trigger}".`);
    },
    true,
  );

  command(
    "stop",
    async (ctx, chat) => {
      const args = readTrigger(ctx.match);
      if (!args || args.rest) {
        await ctx.reply(
          "Use /stop <trigger>. Put multiword triggers in double quotes.",
        );
        return;
      }
      const removed = await repository.removeFilter(chat.id, args.trigger);
      await ctx.reply(
        removed ? "Filter removed." : "That filter was not found.",
      );
    },
    true,
  );

  command("filters", async (ctx, chat) => {
    if (ctx.match.trim()) {
      await ctx.reply("Use /filters without arguments.");
      return;
    }
    const triggers = (await repository.listFilters(chat.id))
      .map(({ trigger }) => trigger)
      .sort();
    await replyCodeList(
      ctx,
      "Filters",
      triggers,
      "No filters saved in this group.",
    );
  });

  async function maybeReply(ctx: Filter<Context, "message">): Promise<void> {
    const { chat, message, from } = ctx;
    if (!isGroup(chat) || !from || from.is_bot) return;
    const text = message.text ?? message.caption;
    const entities = message.entities ?? message.caption_entities;
    if (
      !text?.trim() ||
      text.trimStart().startsWith("/") ||
      entities?.some(({ type }) => type === "bot_command")
    )
      return;
    if ((cooldowns.get(chat.id) ?? 0) > performance.now()) return;

    const match = longestMatch(text, await repository.listFilters(chat.id));
    // Another webhook update may have reserved this chat during the lookup.
    if (!match || (cooldowns.get(chat.id) ?? 0) > performance.now()) return;

    const context = templateContext(ctx, from, chat, links);
    const response = renderMessage(
      parseTemplate(match.source),
      context,
      Math.random(),
    );
    cooldowns.set(chat.id, Infinity);
    try {
      await sendTemplate(ctx, response, message.message_id);
    } finally {
      cooldowns.set(chat.id, performance.now() + cooldownMs);
    }
  }

  composer.on("message", async (ctx, next) => {
    try {
      await maybeReply(ctx);
    } catch (error) {
      logUpdateError(error, ctx);
    }
    await next();
  });

  return composer;
}
