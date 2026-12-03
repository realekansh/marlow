import {
  Composer,
  GrammyError,
  type CommandContext,
  type Context,
  type Filter,
} from "grammy";
import type { ChatMember } from "grammy/types";
import { replyCodeList } from "../../core/command-output.ts";
import { replyWithCommandError } from "../../core/errors.ts";
import {
  isGroupMember,
  noSpecialPermissions,
  type Authorizer,
  type SpecialAccess,
} from "../../core/permissions.ts";
import type { Repository } from "../../storage/repository.ts";

type AccessCommand = CommandContext<Filter<Context, "message:text">>;

export function accessCommands(
  repository: Repository,
  authorize: Authorizer,
  specialAccess: SpecialAccess,
): Composer<Context> {
  const composer = new Composer();
  const messages = composer.on("message:text");
  const { permissions } = specialAccess;

  function command(
    name: string,
    run: (ctx: AccessCommand) => Promise<void>,
  ): void {
    messages.command(name, async (ctx) => {
      try {
        const denial = await authorize(ctx, "group-owner");
        if (denial) await ctx.reply(denial);
        else if (!permissions.length) await ctx.reply(noSpecialPermissions);
        else await run(ctx);
      } catch (error) {
        await replyWithCommandError(ctx, error);
      }
    });
  }

  function change(name: "approve" | "unapprove"): void {
    command(name, async (ctx) => {
      const args = ctx.match.toLowerCase().split(/\s+/).filter(Boolean);
      const reply = ctx.message.reply_to_message;
      if (
        reply &&
        (reply.chat.id !== ctx.chat.id ||
          reply.sender_chat ||
          !reply.from ||
          reply.from.is_bot)
      ) {
        await ctx.reply("Reply to a personal user in this group.");
        return;
      }

      const numeric = reply ? undefined : args.shift();
      const userId =
        reply?.from?.id ??
        (/^[1-9]\d*$/.test(numeric ?? "") ? Number(numeric) : 0);
      if (!Number.isSafeInteger(userId) || userId <= 0) {
        await ctx.reply(
          `Reply to a user or enter their numeric ID first. Use /${name} <user ID> <permission>.`,
        );
        return;
      }

      if (name === "unapprove" && args.length === 1 && args[0] === "all") {
        await repository.revokePermissions(ctx.chat.id, userId);
        await ctx.reply(`Removed all grants for ${userId} in this group.`);
        return;
      }
      const [permission] = args;
      if (args.length !== 1 || !permissions.includes(permission)) {
        await ctx.reply(`Special permissions: ${permissions.join(", ")}.`);
        return;
      }

      if (name === "approve") {
        let member: ChatMember;
        try {
          member = await ctx.getChatMember(userId);
        } catch (error) {
          if (
            !(error instanceof GrammyError) ||
            ![400, 403].includes(error.error_code)
          )
            throw error;
          await ctx.reply(
            "I could not verify that user. Check the ID and make sure I am a group admin.",
          );
          return;
        }
        if (
          !isGroupMember(member) ||
          member.user.id !== userId ||
          member.user.is_bot ||
          ("is_anonymous" in member && member.is_anonymous)
        ) {
          await ctx.reply(
            "Choose a personal user who is a current member of this group.",
          );
          return;
        }
        await repository.grantPermissions(ctx.chat.id, userId, [permission]);
        await ctx.reply(`Approved ${userId} for ${permission} in this group.`);
      } else {
        await repository.revokePermissions(ctx.chat.id, userId, [permission]);
        await ctx.reply(`Removed grants for ${userId} in this group.`);
      }
    });
  }

  change("approve");
  change("unapprove");
  command("approved", async (ctx) => {
    if (ctx.match.trim()) {
      await ctx.reply("Use /approved without arguments.");
      return;
    }
    const users = new Map<number, string[]>();
    for (const { userId, permission } of await repository.listGrants(
      ctx.chat.id,
    )) {
      if (!permissions.includes(permission)) continue;
      const grants = users.get(userId) ?? [];
      grants.push(permission);
      users.set(userId, grants);
    }
    const lines = [...users]
      .sort(([a], [b]) => a - b)
      .map(
        ([userId, permissions]) =>
          `${userId}: ${permissions.sort().join(", ")}`,
      );
    await replyCodeList(ctx, "Approved", lines, "No grants in this group.");
  });

  return composer;
}
