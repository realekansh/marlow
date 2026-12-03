import { Composer, GrammyError, InlineKeyboard, type Context } from "grammy";
import { logUpdateError, replyWithCommandError } from "../../core/errors.ts";
import { isOwner } from "../../core/permissions.ts";
import { helpPrefix, renderHelpPage, renderIntro } from "./pages.ts";

export function helpCommands(ownerId: number, specialPermissions: readonly string[]): Composer<Context> {
  const composer = new Composer();
  const messages = composer.on("message");

  let cachedOwner: { name: string; expiresAt: number } | undefined;
  let ownerLookup: Promise<string> | undefined;

  function getOwnerName(ctx: Context): Promise<string> {
    if (cachedOwner && Date.now() < cachedOwner.expiresAt)
      return Promise.resolve(cachedOwner.name);
    ownerLookup ??= (async () => {
      let name = "my owner";
      let expiresAt = Date.now() + 60_000;
      try {
        const chat = await ctx.api.getChat(ownerId);
        if (
          chat.type === "private" &&
          chat.id === ownerId &&
          chat.first_name.trim()
        ) {
          name = [chat.first_name, chat.last_name].filter(Boolean).join(" ");
          expiresAt = Infinity;
        }
      } catch {
        // A bot may be unable to look up a user until they start a private chat with it.
      }
      cachedOwner = { name, expiresAt };
      return name;
    })().finally(() => {
      ownerLookup = undefined;
    });
    return ownerLookup;
  }

  async function intro(ctx: Context): Promise<string> {
    return renderIntro(ctx.me.first_name, ownerId, await getOwnerName(ctx));
  }

  async function page(ctx: Context, topic: string) {
    return renderHelpPage(topic, {
      intro: await intro(ctx),
      owner: isOwner(ctx, ownerId),
      specialPermissions,
    });
  }

  async function replyInGroup(ctx: Context) {
    const username = ctx.me.username;
    if (!username) return ctx.reply("The private help link is unavailable.");
    return ctx.reply(
      (await intro(ctx)) + "\n\nOpen the help guide in private chat.",
      {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard().url(
          "Open help",
          `https://t.me/${username}?start=help`,
        ),
        link_preview_options: { is_disabled: true },
      },
    );
  }

  async function openHelp(ctx: Context, topic: string): Promise<void> {
    if (ctx.chat?.type !== "private") {
      await replyInGroup(ctx);
      return;
    }
    const { text, options } = await page(ctx, topic);
    await ctx.reply(text, options);
  }

  messages.command("help", async (ctx) => {
    try {
      await openHelp(ctx, ctx.match.trim().toLowerCase());
    } catch (error) {
      await replyWithCommandError(ctx, error);
    }
  });

  messages.command("start", async (ctx, next) => {
    const payload = ctx.match.trim();
    if (payload && payload !== "help") {
      await next();
      return;
    }

    try {
      if (ctx.chat.type !== "private" || payload === "help") {
        await openHelp(ctx, "main");
      } else {
        await ctx.reply(await intro(ctx), {
          parse_mode: "HTML",
          link_preview_options: { is_disabled: true },
          reply_markup: new InlineKeyboard().text("Help", helpPrefix + "main"),
        });
      }
    } catch (error) {
      await replyWithCommandError(ctx, error);
    }
  });

  composer.on("callback_query:data", async (ctx, next) => {
    const data = ctx.callbackQuery.data;
    if (!data.startsWith(helpPrefix)) {
      await next();
      return;
    }

    try {
      await ctx.answerCallbackQuery();
    } catch (error) {
      logUpdateError(error, ctx);
    }

    if (ctx.callbackQuery.message?.chat.type !== "private") return;

    const { text, options } = await page(ctx, data.slice(helpPrefix.length));
    try {
      await ctx.editMessageText(text, options);
    } catch (error) {
      if (
        error instanceof GrammyError &&
        error.error_code === 400 &&
        error.description.toLowerCase().includes("message is not modified")
      )
        return;
      logUpdateError(error, ctx);
    }
  });

  return composer;
}
