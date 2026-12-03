import type { Context } from "grammy";
import type { Chat, ChatMember } from "grammy/types";
import type { Repository } from "../storage/repository.ts";

export type GroupChat = Chat.GroupChat | Chat.SupergroupChat;

export function isGroup(chat: Chat): chat is GroupChat {
  return chat.type === "group" || chat.type === "supergroup";
}

export function isGroupMember(member: ChatMember): boolean {
  return (
    member.status === "creator" ||
    member.status === "administrator" ||
    member.status === "member" ||
    (member.status === "restricted" && member.is_member)
  );
}

const rightNames = {
  can_change_info: "Change group info",
  can_pin_messages: "Pin messages",
  can_delete_messages: "Delete messages",
} as const;

const groupRights = {
  welcome: "can_change_info",
  notes: "can_change_info",
  filters: "can_change_info",
  pins: "can_pin_messages",
  purges: "can_delete_messages",
} as const;

export type GroupPermission = keyof typeof groupRights;
type Policy = GroupPermission | "owner" | "group-owner";

export function isOwner(ctx: Context, ownerId: number): boolean {
  return (
    ctx.senderChat === undefined && ctx.from?.id === ownerId && !ctx.from.is_bot
  );
}

export function createAuthorizer(ownerId: number) {
  return async (
    ctx: Context,
    policy: Policy,
    botAdminMessage?: string,
  ): Promise<string | undefined> => {
    if (policy === "owner" || policy === "group-owner") {
      if (!isOwner(ctx, ownerId))
        return "Only the bot owner can use this command.";
      if (policy === "group-owner" && (!ctx.chat || !isGroup(ctx.chat))) {
        return "Use this command in a group.";
      }
      return;
    }
    if (!Object.hasOwn(groupRights, policy))
      return "You are not allowed to use this command.";

    const chat = ctx.chat;
    if (!chat || !isGroup(chat)) return "Use this command in a group.";
    const right = groupRights[policy];
    const label = rightNames[right];
    const denial = `You need the "${label}" admin right to do that.`;
    // Callback authorization uses the user who pressed the button.
    const sender = ctx.callbackQuery ? undefined : ctx.senderChat;
    const user = ctx.from;
    if (sender ? sender.id !== chat.id : !user) return denial;

    const botMember = await ctx.getChatMember(ctx.me.id);
    if (
      botMember.status !== "creator" &&
      (botMember.status !== "administrator" ||
        (right !== "can_change_info" && !botMember[right]))
    ) {
      return botAdminMessage ?? `I need the "${label}" admin right to do that.`;
    }

    if (sender) {
      const candidates = (await ctx.getChatAdministrators()).filter(
        (member) => member.is_anonymous,
      );
      if (
        candidates.length &&
        candidates.every(
          (member) => member.status === "creator" || member[right],
        )
      )
        return;
      return "Send this command as yourself so I can verify your admin right.";
    }
    if (!user) return denial;
    const caller = await ctx.getChatMember(user.id);
    if (
      caller.status === "creator" ||
      (caller.status === "administrator" && caller[right])
    )
      return;
    return denial;
  };
}

export type Authorizer = ReturnType<typeof createAuthorizer>;

const reservedPermissions = new Set([
  ...Object.keys(groupRights),
  "stats",
  "restart",
  "approve",
  "unapprove",
  "approved",
  "all",
]);

export const specialPermissions: readonly string[] = [];
export const noSpecialPermissions = "No special permissions are available yet.";

export function createSpecialAccess(
  ownerId: number,
  repository: Repository,
  registry: readonly string[] = specialPermissions,
) {
  const permissions = [...new Set(registry)].filter(
    (name) => /^[a-z][a-z0-9_-]*$/.test(name) && !reservedPermissions.has(name),
  );
  return {
    permissions,
    async canUse(ctx: Context, permission: string): Promise<boolean> {
      if (
        !permissions.includes(permission) ||
        ctx.senderChat ||
        !ctx.from ||
        ctx.from.is_bot
      )
        return false;
      if (isOwner(ctx, ownerId)) return true;
      const chat = ctx.chat;
      return chat && isGroup(chat)
        ? repository.hasPermission(chat.id, ctx.from.id, permission)
        : false;
    },
  };
}

export type SpecialAccess = ReturnType<typeof createSpecialAccess>;
