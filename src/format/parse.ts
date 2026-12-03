import { normalizeNoteName } from "./note-name.ts";
import {
  FormattingError,
  type ButtonTarget,
  type Filling,
  type Node,
  type ParsedTemplate,
  type Range,
  type SendOption,
  type TemplateSource,
} from "./types.ts";

const markers = {
  "*": "bold",
  _: "italic",
  __: "underline",
  "~": "strikethrough",
  "||": "spoiler",
} as const;

type Marker = keyof typeof markers;
type Frame = { marker: Marker; start: number; nodes: Node[] };

const fillings: readonly Filling[] = [
  "first",
  "last",
  "fullname",
  "username",
  "mention",
  "id",
  "chatname",
];
const sendOptions: readonly SendOption[] = [
  "preview",
  "nonotif",
  "protect",
  "mediaspoiler",
];
const buttonPrefix = "buttonurl://";
const literalEntities = new Set([
  "code",
  "pre",
  "url",
  "email",
  "phone_number",
  "mention",
  "hashtag",
  "cashtag",
  "bot_command",
  "custom_emoji",
  "date_time",
]);

function normalizeUrl(raw: string): string | undefined {
  if (!raw || /[\s\x00-\x1f\\]/u.test(raw)) return;
  const explicit = /^[a-z][a-z0-9+.-]*:/i.test(raw);
  const bareHostWithPort =
    /^(?:[\w-]+(?:\.[\w-]+)+|localhost):\d+(?:[/?#]|$)/iu.test(raw);
  if (explicit && !bareHostWithPort && !/^(?:https?|tg):\/\//i.test(raw))
    return;
  if (raw.startsWith("/") || raw.startsWith("#")) return;

  const url = !explicit || bareHostWithPort ? `https://${raw}` : raw;
  try {
    const parsed = new URL(url);
    if (!parsed.hostname || parsed.username || parsed.password) return;
    return url;
  } catch {
    return;
  }
}

function buttonTarget(value: string): ButtonTarget {
  if (value.startsWith("#")) {
    const name = normalizeNoteName(value.slice(1));
    if (!name) {
      throw new FormattingError(
        "Use a note name of 1 to 32 letters, digits, underscores, or hyphens.",
      );
    }
    return { kind: "note", name };
  }
  const url = normalizeUrl(value);
  if (!url)
    throw new FormattingError(
      "Use an HTTP, HTTPS, or Telegram URL for buttons.",
    );
  return { kind: "url", url };
}

function appendText(nodes: Node[], start: number, end: number): void {
  if (start === end) return;
  const previous = nodes.at(-1);
  if (previous?.kind === "text" && previous.end === start) {
    previous.end = end;
  } else {
    nodes.push({ kind: "text", start, end });
  }
}

type Line = Range & { next: number };

function readLines(text: string): Line[] {
  const lines: Line[] = [];
  let start = 0;
  for (const match of text.matchAll(/\r?\n/g)) {
    const end = match.index;
    const next = end + match[0].length;
    lines.push({ start, end, next });
    start = next;
  }
  lines.push({ start, end: text.length, next: text.length });
  return lines;
}

class Parser {
  private readonly text: string;
  private readonly literal: Uint8Array;
  private readonly nativeQuote: Uint8Array;

  constructor(source: TemplateSource) {
    this.text = source.text;
    this.literal = new Uint8Array(this.text.length);
    this.nativeQuote = new Uint8Array(this.text.length);
    for (const { type, offset, length } of source.entities ?? []) {
      if (literalEntities.has(type))
        this.literal.fill(1, offset, offset + length);
      if (type === "blockquote" || type === "expandable_blockquote") {
        this.nativeQuote.fill(1, offset, offset + length);
      }
    }
  }

  variants(): ParsedTemplate["variants"] {
    const variants: Array<Range & { nodes: Node[] }> = [];
    const lines = readLines(this.text);
    let first = 0;

    for (let index = 0; index <= lines.length; index++) {
      const line = lines[index];
      if (
        line &&
        (this.literal.subarray(line.start, line.end).includes(1) ||
          this.text.slice(line.start, line.end).trim() !== "%%%")
      )
        continue;

      if (first < index) {
        const start = lines[first].start;
        const end = lines[index - 1].end;
        if (
          (first === 0 && index === lines.length) ||
          this.text.slice(start, end).trim()
        ) {
          variants.push({
            start,
            end,
            nodes: this.blocks(lines.slice(first, index)),
          });
        }
      }
      first = index + 1;
    }

    return variants.length
      ? variants
      : [{ start: 0, end: this.text.length, nodes: [] }];
  }

  private blocks(lines: Line[]): Node[] {
    const nodes: Node[] = [];
    let plainStart = lines[0].start;
    const quoted = ({ start }: Line) =>
      this.text[start] === ">" &&
      !this.literal[start] &&
      !this.nativeQuote[start];

    for (let index = 0; index < lines.length; index++) {
      const first = lines[index];
      if (!quoted(first)) continue;

      nodes.push(...this.inline(plainStart, first.start));
      const prefixes = new Map<number, number>();
      while (true) {
        const { start } = lines[index];
        prefixes.set(start, start + (this.text[start + 1] === " " ? 2 : 1));
        if (!lines[index + 1] || !quoted(lines[index + 1])) break;
        index++;
      }

      const { end } = lines[index];
      const children = this.inline(first.start, end, prefixes);
      const last = children.at(-1);
      // An unmatched terminal spoiler marker expands a quote. A paired spoiler stays inline.
      const expandable =
        last?.kind === "text" &&
        last.end === end &&
        last.start <= end - 2 &&
        this.text.slice(end - 2, end) === "||" &&
        !this.isEscaped(end - 2) &&
        !this.literal[end - 2] &&
        !this.literal[end - 1];
      if (expandable) {
        last.end -= 2;
        if (last.start === last.end) children.pop();
      }
      nodes.push({
        kind: "style",
        style: expandable ? "expandable_blockquote" : "blockquote",
        children,
      });
      plainStart = end;
    }

    nodes.push(...this.inline(plainStart, lines.at(-1)!.end));
    return nodes;
  }

  private inline(
    start: number,
    end: number,
    prefixes?: ReadonlyMap<number, number>,
    links = true,
  ): Node[] {
    const root: Node[] = [];
    const frames: Frame[] = [];
    const fillingPattern = /\{([A-Za-z0-9_-]+)\}/y;
    let index = start;

    while (index < end) {
      const current = frames.at(-1);
      const nodes = current?.nodes ?? root;
      const prefixEnd = prefixes?.get(index);
      if (prefixEnd !== undefined) {
        index = prefixEnd;
        continue;
      }
      const char = this.text[index];
      if (this.literal[index]) {
        appendText(nodes, index, index + 1);
        index++;
        continue;
      }

      const next = this.text[index + 1];
      if (
        char === "\\" &&
        index + 1 < end &&
        !this.literal[index + 1] &&
        "\\*_~|`[]{}>".includes(next)
      ) {
        appendText(nodes, index + 1, index + 2);
        index += 2;
        continue;
      }

      if (char === "`") {
        let close = this.text.indexOf("`", index + 1);
        while (close !== -1 && close < end && this.literal[close]) {
          close = this.text.indexOf("`", close + 1);
        }
        if (
          close >= index + 2 &&
          close < end &&
          !this.text.slice(index + 1, close).includes("\n")
        ) {
          nodes.push({
            kind: "style",
            style: "code",
            children: [{ kind: "text", start: index + 1, end: close }],
          });
          index = close + 1;
          continue;
        }
        if (close === index + 1 && close < end) {
          appendText(nodes, index, close + 1);
          index = close + 1;
          continue;
        }
      }

      if (char === "{") {
        fillingPattern.lastIndex = index;
        const match = fillingPattern.exec(this.text);
        const tokenEnd = fillingPattern.lastIndex;
        if (match && tokenEnd <= end) {
          const native = this.literal.subarray(index, tokenEnd).includes(1);
          const filling = !native && fillings.find((name) => name === match[1]);
          const option =
            !native && sendOptions.find((name) => name === match[1]);
          const range = { start: index, end: tokenEnd };
          if (filling) {
            nodes.push({ ...range, kind: "filling", name: filling });
          } else if (option) {
            nodes.push({ ...range, kind: "option", name: option });
          } else {
            appendText(nodes, index, tokenEnd);
          }
          index = tokenEnd;
          continue;
        }
      }

      if (char === "[" && links) {
        const link = this.readLink(index, end);
        if (link) {
          nodes.push(link);
          index = link.end;
          continue;
        }
      }

      const marker = this.markerAt(index, end, current?.marker);
      if (marker) {
        if (current?.marker === marker) {
          frames.pop();
          const parent = frames.at(-1)?.nodes ?? root;
          if (current.nodes.length) {
            parent.push({
              kind: "style",
              style: markers[marker],
              children: current.nodes,
            });
          } else {
            appendText(parent, current.start, index + marker.length);
          }
        } else if (frames.some((frame) => frame.marker === marker)) {
          appendText(nodes, index, index + marker.length);
        } else {
          frames.push({ marker, start: index, nodes: [] });
        }
        index += marker.length;
        continue;
      }

      appendText(nodes, index, index + 1);
      index++;
    }

    // Keep unclosed markers exactly as typed, including valid markup that follows them.
    for (const frame of frames) {
      appendText(root, frame.start, frame.start + frame.marker.length);
      root.push(...frame.nodes);
    }
    return root;
  }

  private markerAt(
    index: number,
    end: number,
    open?: Marker,
  ): Marker | undefined {
    const char = this.text[index];
    const pair =
      index + 1 < end &&
      !this.literal[index + 1] &&
      this.text[index + 1] === char;
    if (char === "_") {
      const closesTriple =
        open === "_" && index + 2 < end && this.text[index + 2] === "_";
      return pair && !closesTriple ? "__" : "_";
    }
    if (char === "|" && pair) return "||";
    if (char === "*" || char === "~") return char;
  }

  private isEscaped(index: number): boolean {
    let start = index;
    while (
      start > 0 &&
      this.text[start - 1] === "\\" &&
      !this.literal[start - 1]
    )
      start--;
    return (index - start) % 2 === 1;
  }

  private readLink(
    start: number,
    end: number,
  ): Extract<Node, { kind: "button" | "link" }> | undefined {
    let labelEnd = start + 1;
    for (; labelEnd < end; labelEnd++) {
      const char = this.text[labelEnd];
      if (char === "\n" || char === "[") return;
      if (char === "]") break;
      if (char === "\\" && this.text[labelEnd + 1] === "]") labelEnd++;
    }
    if (
      labelEnd === start + 1 ||
      this.text[labelEnd + 1] !== "(" ||
      labelEnd + 2 >= end
    )
      return;

    let depth = 1;
    let cursor = labelEnd + 2;
    for (; cursor < end; cursor++) {
      const char = this.text[cursor];
      if (char === "\n") return;
      if (char === "(") depth++;
      if (char === ")") {
        depth--;
        if (depth === 0) break;
      }
    }
    if (cursor === end) return;

    const destination = this.text.slice(labelEnd + 2, cursor);
    if (destination.startsWith(buttonPrefix)) {
      const data = destination.slice(buttonPrefix.length);
      const sameRow = data.endsWith(":same");
      return {
        kind: "button",
        start,
        end: cursor + 1,
        label: this.inline(start + 1, labelEnd, undefined, false),
        target: buttonTarget(sameRow ? data.slice(0, -5) : data),
        sameRow,
      };
    }

    const url = normalizeUrl(destination);
    if (!url) return;
    return {
      kind: "link",
      start,
      end: cursor + 1,
      url,
      children: this.inline(start + 1, labelEnd, undefined, false),
    };
  }
}

export function parseTemplate(source: TemplateSource): ParsedTemplate {
  return { source, variants: new Parser(source).variants() };
}
