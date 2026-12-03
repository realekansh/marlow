import { replyCodeList } from "../../core/command-output.ts";
import {
  Composer,
  type CommandContext,
  type Context,
  type Filter,
} from "grammy";
import { logUpdateError } from "../../core/errors.ts";
import { noteLinkPrefix, type NoteLinkCodec } from "../../core/note-links.ts";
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
  normalizeNoteName,
  parseTemplate,
  sliceTemplateSource,
} from "../../format/index.ts";
import type { Repository } from "../../storage/repository.ts";

type NoteCommand = CommandContext<Filter<Context, "message:text">>;
const badName =
  "Note names need 1 to 32 letters, digits, underscores, or hyphens.";

export function noteCommands(
  repository: Repository,
  links: NoteLinkCodec,
  authorize: Authorizer,
): Composer<Context> {
  const composer = new Composer();
  const messages = composer.on("message:text");

  function command(
    name: string,
    run: (ctx: NoteCommand, chat: GroupChat) => Promise<void>,
    admin = false,
  ): void {
    messages.command(name, async (ctx) => {
      try {
        if (!isGroup(ctx.chat)) {
          await ctx.reply("Use this command in a group.");
          return;
        }
        const denial = admin
          ? await authorize(
              ctx,
              "notes",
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

  async function openNote(
    ctx: Context,
    chat: GroupChat,
    name: string,
  ): Promise<void> {
    const source = await repository.getNote(chat.id, name);
    if (!source) {
      await ctx.reply("That note was not found.");
      return;
    }

    const context = templateContext(ctx, ctx.from ?? ctx.me, chat, links);
    await sendTemplate(
      ctx,
      renderMessage(parseTemplate(source), context, Math.random()),
    );
  }

  command(
    "save",
    async (ctx, chat) => {
      const rawName = ctx.match.match(/^\S+/)?.[0] ?? "";
      const name = normalizeNoteName(rawName);
      if (!name) {
        await ctx.reply(
          rawName
            ? badName
            : "Use /save <name> <text>, or reply with /save <name>.",
        );
        return;
      }

      const text = ctx.match.slice(rawName.length).trimStart();
      const message = ctx.message;
      const source = text
        ? sliceTemplateSource(
            { text: message.text, entities: message.entities },
            message.text.length - text.length,
          )
        : message.reply_to_message &&
          templateFromReply(message.reply_to_message);
      if (!source) {
        await ctx.reply(
          "Add text or reply to a text or media message with /save <name>.",
        );
        return;
      }

      validateTemplate(
        source,
        templateContext(ctx, ctx.from ?? ctx.me, chat, links),
      );
      await repository.saveNote(chat.id, name, source);
      await ctx.reply(`Saved #${name}.`);
    },
    true,
  );

  command("get", async (ctx, chat) => {
    const name = normalizeNoteName(ctx.match.trim());
    if (name) await openNote(ctx, chat, name);
    else await ctx.reply("Use /get <name>. " + badName);
  });

  command(
    "clear",
    async (ctx, chat) => {
      const name = normalizeNoteName(ctx.match.trim());
      if (!name) {
        await ctx.reply("Use /clear <name>. " + badName);
        return;
      }

      const removed = await repository.clearNote(chat.id, name);
      await ctx.reply(removed ? "Note removed." : "That note was not found.");
    },
    true,
  );

  command("notes", async (ctx, chat) => {
    if (ctx.match.trim()) {
      await ctx.reply("Use /notes without arguments.");
      return;
    }
    const names = await repository.listNotes(chat.id);
    await replyCodeList(
      ctx,
      "Notes",
      names.map((name) => `#${name}`),
      "No notes saved in this group.",
    );
  });

  messages.command("start", async (ctx, next) => {
    const payload = ctx.match.trim();
    if (!payload.startsWith(noteLinkPrefix) && !/^note_-?\d+_/.test(payload)) {
      await next();
      return;
    }

    try {
      if (ctx.chat.type !== "private" || !ctx.from || ctx.senderChat) {
        await ctx.reply("Open note links in a private chat with me.");
        return;
      }

      const note = links.decode(payload);
      if (!note) {
        await ctx.reply("This note link is invalid.");
        return;
      }

      let membership;
      try {
        membership = await ctx.api.getChatMember(note.chatId, ctx.from.id);
      } catch (error) {
        logUpdateError(error, ctx);
        await ctx.reply(
          "I could not verify your membership in the source group.",
        );
        return;
      }
      if (membership.user.id !== ctx.from.id || !isGroupMember(membership)) {
        await ctx.reply(
          "You need to be a member of the source group to open this note.",
        );
        return;
      }

      const chat = await ctx.api.getChat(note.chatId);
      if (chat.id !== note.chatId || !isGroup(chat)) {
        await ctx.reply("This note link is invalid.");
        return;
      }
      await openNote(ctx, chat, note.name);
    } catch (error) {
      await replyWithTemplateError(ctx, error);
    }
  });

  messages.hears(/^#[A-Za-z0-9_-]{1,32}$/, async (ctx, next) => {
    if (!isGroup(ctx.chat)) {
      await next();
      return;
    }
    const name = normalizeNoteName(ctx.message.text.slice(1));
    if (!name) return;
    try {
      await openNote(ctx, ctx.chat, name);
    } catch (error) {
      await replyWithTemplateError(ctx, error);
    }
  });

  return composer;
}
