import type { ChatMember, Update, User } from "grammy/types";
import { expect, it, vi } from "vitest";
import { createBot } from "../src/bot.ts";
import { createSpecialAccess } from "../src/core/permissions.ts";
import { MemoryRepository } from "../src/storage/memory.ts";
import { botInfo } from "./bot-info.ts";

const person = (id: number): User => ({
  id,
  is_bot: false,
  first_name: "Person",
});
const owner = person(42),
  admin = person(43),
  approved = person(44),
  member = person(45);
const group = { id: -10010, type: "supergroup", title: "Group" } as const;
const other = { ...group, id: -10020 };
const reply = {
  chat: group,
  message_id: 10,
  date: Math.floor(Date.now() / 1000),
  from: approved,
  text: "Target",
  reply_to_message: undefined,
};
const testPermission = "test_feature";

function setup(permissions?: readonly string[]) {
  const repo = new MemoryRepository();
  const restart = vi.fn();
  const options = {
    botRight: true,
    callerRight: true,
    botAdmin: true,
    anonymousTarget: false,
    rejectLookup: false,
    ownerLookup: true,
  };
  const special = createSpecialAccess(owner.id, repo, permissions);
  const bot = createBot(
    "123:synthetic_token",
    { ownerId: owner.id, repository: repo, version: "0.1.0", restart },
    { botInfo },
    special,
  );
  bot.command("testfeature", async (ctx) => {
    const allowed = await special.canUse(ctx, ctx.match || testPermission);
    await ctx.reply(
      allowed ? "Special access granted." : "Special access denied.",
    );
  });
  const calls: { method: string; payload: Record<string, unknown> }[] = [];
  let id = 20;
  bot.api.config.use(async (_prev, method, payload) => {
    calls.push({ method, payload: payload as Record<string, unknown> });
    if (method === "getChat" && "chat_id" in payload) {
      if (!options.ownerLookup)
        return { ok: false, error_code: 400, description: "chat not found" };
      return {
        ok: true,
        result: {
          type: "private",
          id: owner.id,
          first_name: "A <&",
          last_name: "B",
        } as never,
      };
    }
    if (method === "getChatMember" && "user_id" in payload) {
      const target = Number(payload.user_id);
      if (target === approved.id && options.rejectLookup)
        return { ok: false, error_code: 400, description: "user not found" };
      const user = target === botInfo.id ? botInfo : person(target);
      const status: ChatMember =
        target === admin.id ||
        (target === botInfo.id && options.botAdmin) ||
        (target === approved.id && options.anonymousTarget)
          ? {
              status: "administrator",
              user,
              can_be_edited: false,
              is_anonymous: target === approved.id,
              can_manage_chat: true,
              can_change_info:
                target === botInfo.id ? options.botRight : options.callerRight,
              can_pin_messages:
                target === botInfo.id ? options.botRight : options.callerRight,
              can_delete_messages:
                target === botInfo.id ? options.botRight : options.callerRight,
              can_manage_video_chats: false,
              can_restrict_members: false,
              can_promote_members: false,
              can_invite_users: false,
              can_post_stories: false,
              can_edit_stories: false,
              can_delete_stories: false,
              can_send_welcome_messages: false,
            }
          : { status: "member", user };
      return { ok: true, result: status as never };
    }
    if (method === "sendMessage")
      return { ok: true, result: { message_id: 2000 } as never };
    return { ok: true, result: true as never };
  });
  async function send(
    text: string,
    from = owner,
    fields: Partial<NonNullable<Update["message"]>> = {},
  ) {
    calls.length = 0;
    await bot.handleUpdate({
      update_id: ++id,
      message: {
        chat: group,
        message_id: id,
        date: reply.date,
        from,
        text,
        entities: [
          { type: "bot_command", offset: 0, length: text.split(" ")[0].length },
        ],
        ...fields,
      },
    });
    return calls
      .filter(({ method }) => method === "sendMessage")
      .map(({ payload }) => String(payload.text))
      .join("\n");
  }
  return { bot, repo, restart, send, calls, options };
}

const gatewayCases = [
  ["welcome", "/setwelcome Hello"],
  ["welcome", "/welcome"],
  ["welcome", "/welcome on"],
  ["welcome", "/resetwelcome"],
  ["notes", "/save rules Hi"],
  ["notes", "/clear rules"],
  ["filters", "/filter hi Test"],
  ["filters", "/stop hi"],
  ["pins", "/pin"],
  ["pins", "/pin loud"],
  ["pins", "/unpin"],
  ["pins", "/unpinall"],
  ["purges", "/del"],
  ["purges", "/purge"],
  ["purges", "/spurge"],
  ["purges", "/purgefrom"],
  ["purges", "/purgeto"],
] as const;

it.each(gatewayCases)(
  "enforces the %s policy on %s across roles",
  async (permission, command) => {
    const { repo, send, options, calls } = setup([testPermission]);
    const target = { reply_to_message: reply };
    expect(await send(command, member, target)).toContain("You need");
    expect(await send("/approve 44 test_feature")).toContain("Approved");
    expect(await send("/testfeature", approved)).toContain("granted");
    await repo.grantPermissions(group.id, approved.id, [permission]);
    expect(await send(command, approved, target)).toContain("You need");
    expect(await send(command, admin, target)).not.toMatch(
      /You need|I could not complete/,
    );
    expect(await send(command, owner, target)).toContain("You need");
    options.botAdmin = false;
    expect(await send(command, admin, target)).toMatch(
      /Make me a group admin|I need/,
    );
    options.botAdmin = true;
    if (permission === "pins" || permission === "purges") {
      options.botRight = false;
      expect(await send(command, admin, target)).toContain("I need");
      expect(
        calls.some(({ method }) => /^(delete|pin|unpin)/.test(method)),
      ).toBe(false);
    }
  },
);

it("reports an empty production registry for every approval command", async () => {
  const { send, repo } = setup();
  for (const command of [
    "/approve 44 notes",
    "/unapprove 44 all",
    "/approved",
  ]) {
    expect(await send(command)).toBe(
      "No special permissions are available yet.",
    );
    expect(await send(command, admin)).toContain("Only the bot owner");
  }
  expect(await send("/testfeature")).toContain("denied");
  expect(
    await send("/help access", owner, {
      chat: { id: owner.id, type: "private", first_name: "Owner" },
    }),
  ).toContain("No special permissions are available yet.");
  expect(await repo.listGrants(group.id)).toEqual([]);
});

it("grants a test-only permission by reply or ID, scopes access, and revokes immediately", async () => {
  const { repo, send } = setup([testPermission]);
  expect(await send("/testfeature", admin)).toContain("denied");
  expect(await send("/testfeature", approved)).toContain("denied");
  expect(await send("/testfeature", owner)).toContain("granted");
  expect(await send("/testfeature", owner, { sender_chat: group })).toContain(
    "denied",
  );
  expect(await send("/testfeature unknown", owner)).toContain("denied");
  expect(
    await send("/approve test_feature", owner, { reply_to_message: reply }),
  ).toContain("Approved");
  expect(await send("/testfeature", approved)).toContain("granted");
  expect(await send("/testfeature", approved, { chat: other })).toContain(
    "denied",
  );
  expect(await send("/testfeature", admin)).toContain("denied");
  expect(await send("/approved")).toMatch(/44.*test_feature/s);
  expect(await send("/approve 43 test_feature")).toContain("Approved");
  expect(await send("/testfeature", admin)).toContain("granted");
  await send("/unapprove 44 test_feature");
  expect(await send("/testfeature", approved)).toContain("denied");
  await send("/unapprove 43 all");
  expect(await send("/testfeature", admin)).toContain("denied");
  expect(await repo.listGrants(group.id)).toEqual([]);
});

it("keeps owner commands owner-only and rejects unsafe targets and invalid permissions", async () => {
  const reserved = [
    "welcome",
    "notes",
    "filters",
    "pins",
    "purges",
    "restart",
    "stats",
    "approve",
    "unapprove",
    "approved",
    "all",
  ];
  const { send, repo, restart, options } = setup([testPermission, ...reserved]);
  await repo.grantPermissions(group.id, admin.id, [testPermission]);
  for (const user of [admin, approved, member]) {
    for (const command of [
      "/approve 44 test_feature",
      "/unapprove 44 all",
      "/approved",
      "/stats",
      "/restart",
    ]) {
      expect(await send(command, user)).toContain("Only the bot owner");
    }
  }
  for (const name of [...reserved, "unknown", "test_feature test_feature"]) {
    expect(await send(`/approve 44 ${name}`)).toContain("Special permissions");
  }
  expect(await send("/approve test_feature")).toContain("numeric ID");
  expect(
    await send("/approve test_feature", owner, {
      reply_to_message: { ...reply, sender_chat: group },
    }),
  ).toContain("personal user");
  options.anonymousTarget = true;
  expect(await send("/approve 44 test_feature")).toContain("personal user");
  options.rejectLookup = true;
  expect(await send("/approve 44 test_feature")).toContain(
    "could not verify that user",
  );
  expect(await repo.hasPermission(group.id, approved.id, testPermission)).toBe(
    false,
  );
  for (const sender_chat of [
    group,
    { id: -99, type: "channel", title: "Other" } as const,
  ]) {
    expect(await send("/approved", owner, { sender_chat })).toContain(
      "Only the bot owner",
    );
    expect(await send("/stats", owner, { sender_chat })).toContain(
      "Only the bot owner",
    );
  }
  expect(
    await send("/approved", owner, {
      chat: { id: owner.id, type: "private", first_name: "Owner" },
    }),
  ).toContain("in a group");
  expect(restart).not.toHaveBeenCalled();
});

it("introduces the owner with escaped names, caches the lookup, and falls back on errors", async () => {
  const { send, calls } = setup();
  const dm = { id: owner.id, type: "private", first_name: "Owner" } as const;
  expect(await send("/start", owner, { chat: dm })).toContain(
    '<a href="tg://user?id=42">A &lt;&amp; B</a>',
  );
  expect(calls.filter(({ method }) => method === "getChat")).toHaveLength(1);
  expect(await send("/help", owner, { chat: dm })).toContain("<b>Test Bot</b>");
  expect(calls.filter(({ method }) => method === "getChat")).toHaveLength(0);
  const fallback = setup();
  fallback.options.ownerLookup = false;
  expect(await fallback.send("/start", owner, { chat: dm })).toContain(
    '<a href="tg://user?id=42">my owner</a>',
  );
});

it("rechecks Telegram pin rights when the requester confirms unpin all", async () => {
  const { bot, send, calls, options } = setup();
  await send("/unpinall", admin);
  const prompt = calls.find(({ method }) => method === "sendMessage")?.payload;
  const markup = prompt?.reply_markup as {
    inline_keyboard: { callback_data: string }[][];
  };
  const data = markup.inline_keyboard[0][0].callback_data;
  options.callerRight = false;
  calls.length = 0;
  await bot.handleUpdate({
    update_id: 100,
    callback_query: {
      id: "callback",
      data,
      chat_instance: "test-chat",
      from: admin,
      message: {
        chat: group,
        date: reply.date,
        message_id: 2000,
        from: botInfo,
        text: "Confirm",
      },
    },
  });
  expect(
    calls.find(({ method }) => method === "answerCallbackQuery")?.payload.text,
  ).toContain("Pin messages");
  expect(calls.some(({ method }) => method === "unpinAllChatMessages")).toBe(
    false,
  );
});
