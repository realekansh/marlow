import type { MessageEntity } from "grammy/types";
import { entitiesInRange, inlineStyles } from "./source.ts";
import {
  FormattingError,
  type ButtonTarget,
  type Filling,
  type FormatContext,
  type Node,
  type ParsedTemplate,
  type Range,
  type RenderedTemplate,
  type SendOption,
} from "./types.ts";

function fillingValue(
  name: Filling,
  { user, chatName }: FormatContext,
): string {
  switch (name) {
    case "first":
    case "mention":
      return user.first_name;
    case "last":
      return user.last_name ?? "";
    case "fullname":
      return user.last_name
        ? `${user.first_name} ${user.last_name}`
        : user.first_name;
    case "username":
      return user.username ? `@${user.username}` : user.first_name;
    case "id":
      return String(user.id);
    case "chatname":
      return chatName;
  }
}

function buttonUrl(
  target: ButtonTarget,
  links: FormatContext["noteLinks"],
): string {
  if (target.kind === "url") return target.url;
  if (!links) throw new FormattingError("Note buttons are unavailable here.");
  if (!/^[A-Za-z0-9_]+$/.test(links.botUsername)) {
    throw new FormattingError("Note buttons need a valid bot username.");
  }

  const payload = links.payload(target.name);
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(payload)) {
    throw new FormattingError(
      "The note link exceeds Telegram's start payload limit.",
    );
  }
  return `https://t.me/${links.botUsername}?start=${payload}`;
}

function labelText(
  nodes: Node[],
  source: string,
  context: FormatContext,
): string {
  return nodes
    .map((node) => {
      switch (node.kind) {
        case "text":
          return source.slice(node.start, node.end);
        case "filling":
          return fillingValue(node.name, context);
        case "style":
        case "link":
          return labelText(node.children, source, context);
        case "option":
        case "button":
          return "";
      }
    })
    .join("");
}

const quotes = new Set(["blockquote", "expandable_blockquote"]);
const monospace = new Set(["code", "pre"]);

function entityEnd({ offset, length }: MessageEntity): number {
  return offset + length;
}

function contains(outer: MessageEntity, inner: MessageEntity): boolean {
  return outer.offset <= inner.offset && entityEnd(inner) <= entityEnd(outer);
}

function compatible(a: MessageEntity, b: MessageEntity): boolean {
  if (entityEnd(a) <= b.offset || entityEnd(b) <= a.offset) return true;
  if (a.type === b.type || (!contains(a, b) && !contains(b, a))) return false;

  if (quotes.has(a.type) && !quotes.has(b.type) && contains(a, b)) return true;
  if (quotes.has(b.type) && !quotes.has(a.type) && contains(b, a)) return true;

  if (monospace.has(a.type) || monospace.has(b.type)) return false;
  return inlineStyles.has(a.type) || inlineStyles.has(b.type);
}

function addStyle(entity: MessageEntity, accepted: MessageEntity[]): void {
  let spans = [entity];
  for (const existing of accepted) {
    spans = spans.flatMap((span) => {
      if (compatible(span, existing)) return [span];

      const from = Math.max(span.offset, existing.offset);
      const to = Math.min(entityEnd(span), entityEnd(existing));
      return [
        { ...span, length: from - span.offset },
        { ...span, offset: from, length: to - from },
        { ...span, offset: to, length: entityEnd(span) - to },
      ].filter((part) => part.length > 0 && compatible(part, existing));
    });
    if (!spans.length) break;
  }
  accepted.push(...spans);
}

function mergeEntities(
  native: MessageEntity[],
  markup: MessageEntity[],
): MessageEntity[] {
  const entities = [...native, ...markup];
  const accepted: MessageEntity[] = [];
  // Keep native links and other semantic entities before resolving markup overlaps.
  for (const entity of entities) {
    if (
      !inlineStyles.has(entity.type) &&
      accepted.every((other) => compatible(entity, other))
    ) {
      accepted.push(entity);
    }
  }
  for (const entity of entities) {
    if (inlineStyles.has(entity.type)) addStyle(entity, accepted);
  }
  return accepted.sort(
    (a, b) =>
      a.offset - b.offset ||
      b.length - a.length ||
      Number(quotes.has(b.type)) - Number(quotes.has(a.type)),
  );
}

class Renderer {
  private text = "";
  private cursor: number;
  private readonly offsets: number[];
  private readonly entities: MessageEntity[] = [];
  private readonly buttons: RenderedTemplate["buttons"] = [];
  private readonly options = new Set<SendOption>();

  private readonly source: string;
  private readonly range: Range;
  private readonly context: FormatContext;

  constructor(source: string, range: Range, context: FormatContext) {
    this.source = source;
    this.range = range;
    this.context = context;
    this.cursor = range.start;
    this.offsets = new Array<number>(range.end - range.start + 1);
  }

  render(nodes: Node[], source: ParsedTemplate["source"]): RenderedTemplate {
    this.visit(nodes);
    this.skipTo(this.range.end);

    const media = source.media;
    const limit =
      media && media.type !== "sticker" && media.type !== "video_note"
        ? 1024
        : 4096;
    if (this.text.length > limit && [...this.text].length > limit) {
      throw new FormattingError(
        `Rendered ${limit === 1024 ? "caption" : "text"} exceeds ${limit} characters.`,
      );
    }

    const native = entitiesInRange(source.entities ?? [], this.range).flatMap(
      (entity) => {
        const offset = this.offsets[entity.offset];
        const length = this.offsets[entity.offset + entity.length] - offset;
        return length > 0 ? [{ ...entity, offset, length }] : [];
      },
    );

    return {
      text: this.text,
      entities: mergeEntities(native, this.entities),
      buttons: this.buttons,
      ...(media && { media }),
      options: {
        link_preview_options: { is_disabled: !this.options.has("preview") },
        ...(this.options.has("nonotif") && { disable_notification: true }),
        ...(this.options.has("protect") && { protect_content: true }),
        ...(this.options.has("mediaspoiler") && { has_spoiler: true }),
      },
    };
  }

  private skipTo(end: number): void {
    this.offsets.fill(
      this.text.length,
      this.cursor - this.range.start,
      end - this.range.start + 1,
    );
    this.cursor = end;
  }

  private writeLiteral({ start, end }: Range): void {
    this.skipTo(start);
    const offset = this.text.length;
    this.text += this.source.slice(start, end);
    for (let index = start; index <= end; index++) {
      this.offsets[index - this.range.start] = offset + index - start;
    }
    this.cursor = end;
  }

  private writeFilling(node: Extract<Node, { kind: "filling" }>): void {
    this.skipTo(node.end);
    const offset = this.text.length;
    const text = fillingValue(node.name, this.context);
    const length = text.length;
    this.text += text;
    this.offsets[node.end - this.range.start] = this.text.length;

    if (length && (node.name === "mention" || node.name === "username")) {
      this.entities.push(
        node.name === "username" && this.context.user.username
          ? { type: "mention", offset, length }
          : { type: "text_mention", offset, length, user: this.context.user },
      );
    }
  }

  private visit(nodes: Node[]): void {
    for (const node of nodes) {
      switch (node.kind) {
        case "text":
          this.writeLiteral(node);
          break;
        case "filling":
          this.writeFilling(node);
          break;
        case "option":
          this.skipTo(node.end);
          this.options.add(node.name);
          break;
        case "button": {
          this.skipTo(node.end);
          const text = labelText(node.label, this.source, this.context);
          if (!text.trim())
            throw new FormattingError("A button needs a label.");
          const button = {
            text,
            url: buttonUrl(node.target, this.context.noteLinks),
          };
          const row = this.buttons.at(-1);
          if (row && node.sameRow) row.push(button);
          else this.buttons.push([button]);
          break;
        }
        case "style":
        case "link": {
          const offset = this.text.length;
          this.visit(node.children);
          const length = this.text.length - offset;
          if (length) {
            this.entities.push(
              node.kind === "style"
                ? { type: node.style, offset, length }
                : { type: "text_link", offset, length, url: node.url },
            );
          }
          break;
        }
      }
    }
  }
}

/** Supply a random draw in [0, 1) to choose a variant. The default selects the first. */
export function renderTemplate(
  template: ParsedTemplate,
  context: FormatContext,
  draw = 0,
): RenderedTemplate {
  if (!Number.isFinite(draw) || draw < 0 || draw >= 1) {
    throw new FormattingError(
      "A variant draw must be at least 0 and less than 1.",
    );
  }
  const variant =
    template.variants[Math.floor(draw * template.variants.length)];
  return new Renderer(template.source.text, variant, context).render(
    variant.nodes,
    template.source,
  );
}
