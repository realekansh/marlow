import type { MessageEntity } from "grammy/types";
import { FormattingError, type Range, type TemplateSource } from "./types.ts";

export const inlineStyles = new Set([
  "bold",
  "italic",
  "underline",
  "strikethrough",
  "spoiler",
]);

export function entitiesInRange(
  entities: readonly MessageEntity[],
  { start, end }: Range,
): MessageEntity[] {
  return entities.flatMap((entity) => {
    const { offset, length } = entity;
    const from = Math.max(offset, start);
    const to = Math.min(offset + length, end);
    if (from >= to) return [];
    if (
      (from !== offset || to !== offset + length) &&
      !inlineStyles.has(entity.type)
    )
      return [];
    return [{ ...entity, offset: from - start, length: to - from }];
  });
}

export function sliceTemplateSource(
  source: TemplateSource,
  start: number,
): TemplateSource {
  if (
    !Number.isInteger(start) ||
    start < 0 ||
    start > source.text.length ||
    (start > 0 && /[\uDC00-\uDFFF]/.test(source.text.charAt(start)))
  ) {
    throw new FormattingError("Invalid template start offset.");
  }
  return {
    ...source,
    text: source.text.slice(start),
    entities: entitiesInRange(source.entities ?? [], {
      start,
      end: source.text.length,
    }),
  };
}
