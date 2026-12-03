import { GrammyError, type Context } from "grammy";
import { logError } from "./logger.ts";

export function logUpdateError(error: unknown, ctx: Context): void {
  logError("Update failed", {
    updateId: ctx.update.update_id,
    apiCode: error instanceof GrammyError ? error.error_code : undefined,
  });
}

export async function replyWithCommandError(ctx: Context, error: unknown): Promise<void> {
  logUpdateError(error, ctx);
  try {
    await ctx.reply("I could not complete that command.");
  } catch {
    logError("Error reply failed", { updateId: ctx.update.update_id });
  }
}
