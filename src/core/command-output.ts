import type { Context } from "grammy";

export function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

export async function replyCodeList(
  ctx: Context,
  title: string,
  items: string[],
  empty: string,
): Promise<void> {
  const heading = `<b>${escapeHtml(title)}</b>`;
  const html = { parse_mode: "HTML" as const };
  if (!items.length) {
    await ctx.reply(`${heading}\n${escapeHtml(empty)}`, html);
    return;
  }

  let body = heading;
  let length = title.length;
  for (const item of items) {
    if (length + 1 + item.length > 4096) {
      await ctx.reply(body, html);
      body = heading;
      length = title.length;
    }
    body += `\n<code>${escapeHtml(item)}</code>`;
    length += 1 + item.length;
  }
  await ctx.reply(body, html);
}
