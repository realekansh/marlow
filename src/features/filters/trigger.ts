import type { SavedFilter } from "../../storage/repository.ts";

const maxTriggerLength = 256;
const wordCharacter = "[\\p{L}\\p{M}\\p{N}\\p{Pc}\\u200C\\u200D]";

function foldCase(text: string): string {
  return text.toLowerCase().normalize("NFC");
}

export function readTrigger(
  args: string,
): { trigger: string; rest: string } | undefined {
  const match = /^(?:"([^"\r\n]*)"|([^\s"]+))(?=\s|$)/u.exec(args);
  if (!match) return;

  const trigger = foldCase((match[1] ?? match[2]).trim());
  if (!trigger || [...trigger].length > maxTriggerLength) return;
  return { trigger, rest: args.slice(match[0].length).trimStart() };
}

export function longestMatch(
  text: string,
  filters: SavedFilter[],
): SavedFilter | undefined {
  const normalized = foldCase(text);
  let best: SavedFilter | undefined;
  let bestLength = 0;

  for (const filter of filters) {
    const trigger = filter.trigger;
    const length = [...trigger].length;
    if (
      best &&
      (length < bestLength ||
        (length === bestLength && trigger >= best.trigger))
    )
      continue;

    const literal = trigger.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const pattern = new RegExp(
      `(?<!${wordCharacter})${literal}(?!${wordCharacter})`,
      "iu",
    );
    if (pattern.test(normalized)) {
      best = filter;
      bestLength = length;
    }
  }

  return best;
}
