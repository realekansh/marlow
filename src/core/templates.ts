import type { Context } from "grammy";
import type { Message, User } from "grammy/types";
import {
  FormattingError,
  parseTemplate,
  renderTemplate,
  type FormatContext,
  type ParsedTemplate,
  type RenderedTemplate,
  type TemplateMedia,
  type TemplateSource,
} from "../format/index.ts";
import type { NoteLinkCodec } from "./note-links.ts";
import type { GroupChat } from "./permissions.ts";
import { logUpdateError, replyWithCommandError } from "./errors.ts";

function mediaFrom(message: Message): TemplateMedia | undefined {
  // Telegram can include both animation and document for the same GIF.
  for (const type of [
    "animation",
    "audio",
    "document",
    "sticker",
    "video",
    "video_note",
    "voice",
  ] as const) {
    const file = message[type];
    if (file) return { type, fileId: file.file_id };
  }
  if (!message.photo?.length) return;
  const photo = message.photo.reduce((largest, size) =>
    size.width * size.height > largest.width * largest.height ? size : largest,
  );
  return { type: "photo", fileId: photo.file_id };
}

export function templateFromReply(
  message: Message,
): TemplateSource | undefined {
  if (message.text?.trim())
    return { text: message.text, entities: message.entities };
  const media = mediaFrom(message);
  if (media)
    return {
      text: message.caption ?? "",
      entities: message.caption_entities,
      media,
    };
}

export async function sendTemplate(
  ctx: Context,
  message: RenderedTemplate,
  replyTo?: number,
): Promise<void> {
  const { text, entities, buttons, media, options } = message;
  const delivery = {
    disable_notification: options.disable_notification,
    protect_content: options.protect_content,
    reply_markup: buttons.length ? { inline_keyboard: buttons } : undefined,
    ...(replyTo !== undefined && {
      reply_parameters: {
        message_id: replyTo,
        allow_sending_without_reply: true,
      },
    }),
  };

  if (!media) {
    await ctx.reply(text, {
      ...delivery,
      entities,
      link_preview_options: options.link_preview_options,
    });
    return;
  }

  const caption = {
    ...delivery,
    caption: text || undefined,
    caption_entities: entities,
  };
  const spoiler = { ...caption, has_spoiler: options.has_spoiler };

  switch (media.type) {
    case "photo":
      await ctx.replyWithPhoto(media.fileId, spoiler);
      break;
    case "video":
      await ctx.replyWithVideo(media.fileId, spoiler);
      break;
    case "animation":
      await ctx.replyWithAnimation(media.fileId, spoiler);
      break;
    case "document":
      await ctx.replyWithDocument(media.fileId, caption);
      break;
    case "audio":
      await ctx.replyWithAudio(media.fileId, caption);
      break;
    case "voice":
      await ctx.replyWithVoice(media.fileId, caption);
      break;
    case "video_note":
      await ctx.replyWithVideoNote(media.fileId, delivery);
      break;
    case "sticker":
      await ctx.replyWithSticker(media.fileId, delivery);
      break;
  }
}

export function templateContext(
  ctx: Context,
  user: User,
  chat: GroupChat,
  links: NoteLinkCodec,
): FormatContext {
  const username = ctx.me.username;
  return {
    user,
    chatName: chat.title,
    noteLinks: username
      ? {
          botUsername: username,
          payload: (name) => links.encode(chat.id, name),
        }
      : undefined,
  };
}

export async function replyWithTemplateError(
  ctx: Context,
  error: unknown,
): Promise<void> {
  if (!(error instanceof FormattingError)) {
    await replyWithCommandError(ctx, error);
    return;
  }
  try {
    await ctx.reply(error.message);
  } catch (replyError) {
    logUpdateError(replyError, ctx);
  }
}

export function renderMessage(
  template: ParsedTemplate,
  context: FormatContext,
  draw: number,
) {
  const rendered = renderTemplate(template, context, draw);
  if (!rendered.media && !rendered.text.trim()) {
    throw new FormattingError("Add text or media to each version.");
  }
  return rendered;
}

export function validateTemplate(
  source: TemplateSource,
  context: FormatContext,
): void {
  const template = parseTemplate(source);
  const count = template.variants.length;
  for (let index = 0; index < count; index++) {
    renderMessage(template, context, (index + 0.5) / count);
  }
}
