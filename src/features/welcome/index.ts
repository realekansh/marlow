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
  isGroupMember,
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
import {
  FormattingError,
  parseTemplate,
  sliceTemplateSource,
} from "../../format/index.ts";
import type { Repository } from "../../storage/repository.ts";

type WelcomeCommand = CommandContext<Filter<Context, "message:text">>;

const defaultWelcome = parseTemplate({
  text: "Welcome to {chatname}, {first}.",
});
export function welcomeCommands(
  repository: Repository,
  links: NoteLinkCodec,
  authorize: Authorizer,
): Composer<Context> {
  const composer = new Composer();
  const messages = composer.on("message:text");

  function command(
    name: string,
    run: (ctx: WelcomeCommand, chat: GroupChat) => Promise<void>,
  ): void {
    messages.command(name, async (ctx) => {
      try {
        if (!isGroup(ctx.chat)) {
          await ctx.reply("Use this command in a group.");
          return;
        }
        const denial = await authorize(
          ctx,
          "welcome",
          "Make me a group admin so I can see new members join.",
        );
        if (denial) await ctx.reply(denial);
        else await run(ctx, ctx.chat);
      } catch (error) {
        await replyWithTemplateError(ctx, error);
      }
    });
  }

  command("setwelcome", async (ctx, chat) => {
    const { message } = ctx;
    const source = ctx.match.trim()
      ? sliceTemplateSource(
          { text: message.text, entities: message.entities },
          message.text.length - ctx.match.length,
        )
      : message.reply_to_message && templateFromReply(message.reply_to_message);

    if (!source) {
      await ctx.reply(
        "Send /setwelcome with text or reply to a text or media message.",
      );
      return;
    }

    validateTemplate(
      source,
      templateContext(ctx, ctx.from ?? ctx.me, chat, links),
    );
    await repository.saveWelcome(chat.id, source);
    await ctx.reply("Welcome message saved.");
  });

  command("welcome", async (ctx, chat) => {
    const mode = ctx.match.trim().toLowerCase();
    if (mode === "on" || mode === "off") {
      await repository.setWelcomeEnabled(chat.id, mode === "on");
      await ctx.reply(`Welcomes are ${mode}.`);
      return;
    }
    if (mode) {
      await ctx.reply("Use /welcome, /welcome on, or /welcome off.");
      return;
    }

    const settings = await repository.getWelcome(chat.id);
    const template = settings.source
      ? parseTemplate(settings.source)
      : defaultWelcome;
    await ctx.reply(
      `Welcomes are ${settings.enabled ? "on" : "off"}. Preview of the ${settings.source ? "custom" : "default"} welcome.`,
    );
    await sendTemplate(
      ctx,
      renderMessage(
        template,
        templateContext(ctx, ctx.from ?? ctx.me, chat, links),
        Math.random(),
      ),
    );
  });

  command("resetwelcome", async (ctx, chat) => {
    if (ctx.match.trim()) {
      await ctx.reply("Use /resetwelcome without arguments.");
      return;
    }
    await repository.resetWelcome(chat.id);
    await ctx.reply("Default welcome restored.");
  });

  composer.on("chat_member", async (ctx) => {
    const {
      chat,
      old_chat_member: before,
      new_chat_member: after,
    } = ctx.chatMember;
    if (!isGroup(chat) || isGroupMember(before) || !isGroupMember(after))
      return;

    try {
      const settings = await repository.getWelcome(chat.id);
      if (!settings.enabled) return;
      const template = settings.source
        ? parseTemplate(settings.source)
        : defaultWelcome;
      const context = templateContext(ctx, after.user, chat, links);
      let rendered;
      try {
        rendered = renderMessage(template, context, Math.random());
      } catch (error) {
        if (!(error instanceof FormattingError)) throw error;
        logUpdateError(error, ctx);
        rendered = renderMessage(defaultWelcome, context, 0);
      }
      await sendTemplate(ctx, rendered);
    } catch (error) {
      logUpdateError(error, ctx);
    }
  });

  return composer;
}
