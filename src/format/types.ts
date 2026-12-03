import type { InlineKeyboardButton, MessageEntity, User } from "grammy/types";

export type TemplateMedia = {
  type:
    | "animation"
    | "audio"
    | "document"
    | "photo"
    | "sticker"
    | "video"
    | "video_note"
    | "voice";
  fileId: string;
};

export type TemplateSource = {
  readonly text: string;
  readonly entities?: readonly MessageEntity[];
  readonly media?: TemplateMedia;
};

export type FormatContext = {
  user: User;
  chatName: string;
  noteLinks?: { botUsername: string; payload: (name: string) => string };
};

export type Range = { start: number; end: number };
export type Filling =
  "first" | "last" | "fullname" | "username" | "mention" | "id" | "chatname";
export type SendOption = "preview" | "nonotif" | "protect" | "mediaspoiler";
type Style = "bold" | "italic" | "underline" | "strikethrough" | "spoiler";
export type ButtonTarget =
  { kind: "url"; url: string } | { kind: "note"; name: string };
export type Node =
  | ({ kind: "text" } & Range)
  | ({ kind: "filling"; name: Filling } & Range)
  | ({ kind: "option"; name: SendOption } & Range)
  | ({
      kind: "button";
      label: Node[];
      target: ButtonTarget;
      sameRow: boolean;
    } & Range)
  | {
      kind: "style";
      style: Style | "code" | "blockquote" | "expandable_blockquote";
      children: Node[];
    }
  | ({ kind: "link"; url: string; children: Node[] } & Range);

export type ParsedTemplate = {
  readonly source: TemplateSource;
  readonly variants: readonly (Range & { nodes: Node[] })[];
};

export type RenderedTemplate = {
  text: string;
  entities: MessageEntity[];
  buttons: InlineKeyboardButton.UrlButton[][];
  media?: TemplateMedia;
  options: {
    link_preview_options: { is_disabled: boolean };
    disable_notification?: true;
    protect_content?: true;
    has_spoiler?: true;
  };
};

export class FormattingError extends Error {}
