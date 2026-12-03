import type { ChatMember, Update, User } from "grammy/types";
import { describe, expect, it, vi } from "vitest";
import { createBot } from "../src/bot.ts";
import { MemoryRepository } from "../src/storage/memory.ts";
import { botInfo } from "./bot-info.ts";

const admin: User = { id: 42, is_bot: false, first_name: "Admin" };
const otherAdmin: User = { id: 43, is_bot: false, first_name: "Other admin" };
const group = {
  type: "supergroup",
  id: -1001234567890,
  title: "Test group",
} as const;
const otherGroup = { ...group, id: -1001234567891 };
const nowSeconds = Math.floor(Date.now() / 1000);
const reply = {
  chat: group,
  message_id: 10,
  date: nowSeconds,
  text: "A message",
  reply_to_message: undefined,
} as const;

type Right = "can_pin_messages" | "can_delete_messages";
type Options = {
  missingCaller?: Right;
  missingBot?: Right;
  failDeleteBatch?: number;
  sentMessageIds?: number[];
};

function setup(options: Options = {}) {
  const bot = createBot(
    "123:synthetic_token",
    {
      ownerId: 999,
      repository: new MemoryRepository(),
      version: "0.1.0",
      restart: () => {},
    },
    { botInfo },
  );
  const calls: { method: string; payload: Record<string, unknown> }[] = [];
  let updateId = 0;
  let deleteBatch = 0;
  let sentMessages = 0;

  bot.api.config.use(async (_prev, method, payload) => {
    calls.push({ method, payload: payload as Record<string, unknown> });
    if (
      (method === "getChatMember" && "user_id" in payload) ||
      method === "getChatAdministrators"
    ) {
      const requested = "user_id" in payload ? payload.user_id : admin.id;
      const memberUser =
        requested === botInfo.id
          ? botInfo
          : requested === admin.id
            ? admin
            : otherAdmin;
      const missing = memberUser.is_bot
        ? options.missingBot
        : options.missingCaller;
      const member: ChatMember = {
        status: "administrator",
        user: memberUser,
        can_be_edited: false,
        is_anonymous: method === "getChatAdministrators",
        can_manage_chat: true,
        can_delete_messages: missing !== "can_delete_messages",
        can_pin_messages: missing !== "can_pin_messages",
        can_manage_video_chats: false,
        can_restrict_members: false,
        can_promote_members: false,
        can_change_info: false,
        can_invite_users: false,
        can_post_stories: false,
        can_edit_stories: false,
        can_delete_stories: false,
        can_send_welcome_messages: false,
      };
      return {
        ok: true,
        result: (method === "getChatAdministrators"
          ? [member]
          : member) as never,
      };
    }
    if (method === "sendMessage")
      return {
        ok: true,
        result: {
          message_id: options.sentMessageIds?.[sentMessages++] ?? 5000,
        } as never,
      };
    if (
      method === "deleteMessages" &&
      ++deleteBatch === options.failDeleteBatch
    ) {
      return {
        ok: false,
        error_code: 400,
        description: "Bad Request: message can't be deleted",
      };
    }
    return { ok: true, result: true as never };
  });

  function send(
    text: string,
    fields: Partial<NonNullable<Update["message"]>> = {},
  ) {
    return bot.handleUpdate({
      update_id: ++updateId,
      message: {
        date: nowSeconds,
        chat: group,
        from: admin,
        message_id: 30,
        text,
        entities: [
          { type: "bot_command", offset: 0, length: text.split(" ")[0].length },
        ],
        ...fields,
      },
    });
  }

  function press(
    data: string,
    from = admin,
    chat: typeof group | typeof otherGroup = group,
    messageId = 5000,
    senderChat?: typeof group,
  ) {
    return bot.handleUpdate({
      update_id: ++updateId,
      callback_query: {
        id: String(updateId),
        data,
        chat_instance: "test-chat",
        from,
        message: {
          date: nowSeconds,
          chat,
          from: botInfo,
          message_id: messageId,
          text: "Confirm",
          sender_chat: senderChat,
        },
      },
    });
  }

  const api = (method: string) =>
    calls
      .filter((call) => call.method === method)
      .map(({ payload }) => payload);
  const lastText = () => api("sendMessage").at(-1)?.text;
  async function prompt() {
    await send("/unpinall");
    const markup = api("sendMessage").at(-1)?.reply_markup as {
      inline_keyboard: { callback_data: string }[][];
    };
    return markup.inline_keyboard[0][0].callback_data;
  }
  return { send, press, api, lastText, prompt };
}

describe("Moderation permissions and inputs", () => {
  it.each([
    ["/pin", "can_pin_messages", "Pin messages", "pinChatMessage"],
    ["/unpin", "can_pin_messages", "Pin messages", "unpinChatMessage"],
    ["/unpinall", "can_pin_messages", "Pin messages", "unpinAllChatMessages"],
    ["/del", "can_delete_messages", "Delete messages", "deleteMessage"],
    ["/purge", "can_delete_messages", "Delete messages", "deleteMessages"],
    ["/spurge", "can_delete_messages", "Delete messages", "deleteMessages"],
    ["/purgefrom", "can_delete_messages", "Delete messages", "deleteMessages"],
    ["/purgeto", "can_delete_messages", "Delete messages", "deleteMessages"],
  ] as const)(
    "checks both sides for %s",
    async (command, right, label, method) => {
      const caller = setup({ missingCaller: right });
      await caller.send(command, { reply_to_message: reply });
      expect(caller.lastText()).toBe(
        `You need the "${label}" admin right to do that.`,
      );
      expect(caller.api(method)).toEqual([]);
      expect(caller.api("sendMessage")[0].reply_markup).toBeUndefined();
      const bot = setup({ missingBot: right });
      await bot.send(command, { reply_to_message: reply });
      expect(bot.lastText()).toBe(
        `I need the "${label}" admin right to do that.`,
      );
      expect(bot.api(method)).toEqual([]);
      expect(bot.api("sendMessage")[0].reply_markup).toBeUndefined();
    },
  );

  it.each([
    ["/pin", "pin"],
    ["/del", "delete"],
    ["/purge", "start the purge"],
  ])("asks for a reply target for %s", async (command, action) => {
    const { send, lastText } = setup();
    await send(command);
    expect(lastText()).toContain(action);
  });

  it("rejects extra arguments, private chats, and commands sent as another channel", async () => {
    const { send, lastText, api } = setup();
    for (const command of [
      "/pin quiet",
      "/unpin extra",
      "/unpinall extra",
      "/del extra",
      "/purge extra",
    ]) {
      await send(command, { reply_to_message: reply });
      expect(lastText()).toMatch(/^Use /);
    }
    await send("/pin", {
      chat: { id: 42, type: "private", first_name: "Admin" },
    });
    expect(lastText()).toBe("Use this command in a group.");
    await send("/pin", {
      reply_to_message: reply,
      sender_chat: { id: -20, type: "channel", title: "Other" },
    });
    expect(lastText()).toContain("You need");
    expect(api("pinChatMessage")).toEqual([]);
  });
});

describe("Pins", () => {
  it("pins silently by default, supports loud, and unpins a reply or the latest pin", async () => {
    const { send, api } = setup();
    await send("/pin", { reply_to_message: reply });
    await send("/pin loud", { reply_to_message: reply });
    expect(api("pinChatMessage")).toMatchObject([
      { chat_id: group.id, message_id: 10, disable_notification: true },
      { chat_id: group.id, message_id: 10, disable_notification: false },
    ]);
    await send("/unpin", { reply_to_message: reply });
    await send("/unpin");
    expect(api("unpinChatMessage")).toMatchObject([
      { chat_id: group.id, message_id: 10 },
      { chat_id: group.id },
    ]);
    expect(api("unpinChatMessage")[1].message_id).toBeUndefined();
  });

  it("allows anonymous group admins to pin but asks them to identify themselves for unpin all", async () => {
    const { send, api, lastText } = setup();
    await send("/pin", {
      reply_to_message: reply,
      sender_chat: group,
      from: undefined,
    });
    expect(api("pinChatMessage")).toHaveLength(1);
    await send("/unpinall", { sender_chat: group, from: undefined });
    expect(lastText()).toBe(
      "Send /unpinall as yourself so I can verify your confirmation.",
    );
  });

  it("requires a personal message if anonymous admins may lack the requested right", async () => {
    const { send, api, lastText } = setup({
      missingCaller: "can_pin_messages",
    });
    await send("/pin", {
      reply_to_message: reply,
      sender_chat: group,
      from: undefined,
    });
    expect(api("getChatAdministrators")).toHaveLength(1);
    expect(api("pinChatMessage")).toEqual([]);
    expect(lastText()).toContain("as yourself");
  });

  it("binds confirmation to the requester, prompt and group, then accepts it only once", async () => {
    const { prompt, press, api } = setup();
    const token = await prompt();
    expect(Buffer.byteLength(token)).toBeLessThanOrEqual(64);
    expect(api("unpinAllChatMessages")).toEqual([]);
    await press(token, otherAdmin);
    expect(api("answerCallbackQuery").at(-1)?.text).toBe(
      "Only the requester can confirm.",
    );
    await press(token, admin, otherGroup);
    await press(token, admin, group, 5001);
    expect(api("unpinAllChatMessages")).toEqual([]);
    await Promise.all([press(token), press(token)]);
    expect(api("unpinAllChatMessages")).toEqual([{ chat_id: group.id }]);
    expect(api("answerCallbackQuery")).toHaveLength(5);
  });

  it.each(["missingCaller", "missingBot"] as const)(
    "rechecks %s at confirmation time",
    async (side) => {
      const options: Options = {};
      const { prompt, press, api } = setup(options);
      const token = await prompt();
      options[side] = "can_pin_messages";
      await press(token);
      expect(api("answerCallbackQuery").at(-1)?.text).toContain("Pin messages");
      expect(api("unpinAllChatMessages")).toEqual([]);
    },
  );

  it("checks the user who clicked even when the prompt has a sender chat", async () => {
    const options: Options = {};
    const { prompt, press, api } = setup(options);
    const token = await prompt();
    options.missingCaller = "can_pin_messages";
    await press(token, admin, group, 5000, group);
    expect(api("getChatAdministrators")).toEqual([]);
    expect(api("answerCallbackQuery").at(-1)?.text).toBe(
      'You need the "Pin messages" admin right to do that.',
    );
    expect(api("unpinAllChatMessages")).toEqual([]);
  });

  it("expires confirmations", async () => {
    const { prompt, press, api } = setup();
    using clock = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    const token = await prompt();
    clock.mockReturnValue(1_060_000);
    await press(token);
    expect(api("answerCallbackQuery").at(-1)?.text).toContain("expired");
    expect(api("unpinAllChatMessages")).toEqual([]);
  });
});

describe("Delete and purge", () => {
  it("deletes the reply target and the command for /del", async () => {
    const { send, api } = setup();
    await send("/del", { reply_to_message: reply });
    expect(api("deleteMessage")).toEqual([
      { chat_id: group.id, message_id: 10 },
      { chat_id: group.id, message_id: 30 },
    ]);
  });

  it("purges over 100 IDs in batches, including both endpoints, without claiming a count", async () => {
    const { send, api, lastText } = setup();
    await send("/purge", { reply_to_message: reply, message_id: 244 });
    const batches = api("deleteMessages").map(
      ({ message_ids }) => message_ids as number[],
    );
    expect(batches.map((batch) => batch.length)).toEqual([100, 100, 35]);
    expect(batches.flat()).toEqual(
      Array.from({ length: 235 }, (_, i) => i + 10),
    );
    expect(lastText()).toBe("Purge complete.");
  });

  it("accepts 1000 IDs including the command and rejects 1001 without deleting anything", async () => {
    const capped = setup();
    await capped.send("/purge", { reply_to_message: reply, message_id: 1009 });
    expect(capped.api("deleteMessages")).toHaveLength(10);
    const excess = setup();
    await excess.send("/purge", { reply_to_message: reply, message_id: 1010 });
    expect(excess.api("deleteMessages")).toEqual([]);
    expect(excess.lastText()).toContain("1000");
  });

  it.each(["/del", "/purge"])(
    "rejects a target at least 48 hours old for %s",
    async (command) => {
      const { send, api, lastText } = setup();
      await send(command, {
        reply_to_message: { ...reply, date: nowSeconds - 48 * 3600 },
      });
      expect(api("deleteMessage")).toEqual([]);
      expect(api("deleteMessages")).toEqual([]);
      expect(lastText()).toContain("48 hours");
    },
  );

  it("stops on a failed batch and explains the age limit without giving a deleted count", async () => {
    const { send, api, lastText } = setup({ failDeleteBatch: 2 });
    using log = vi.spyOn(console, "error").mockImplementation(() => {});
    await send("/purge", { reply_to_message: reply, message_id: 244 });
    expect(api("deleteMessages")).toHaveLength(2);
    expect(lastText()).toBe(
      "The purge stopped early. Some messages may already have been deleted. Telegram only deletes messages under 48 hours old and may reject some service messages.",
    );
    expect(log.mock.calls.flat().join(" ")).not.toContain("Bad Request");
  });
});

describe("Purge variants", () => {
  it("includes both endpoints and counts a marking command and notice within the range only once", async () => {
    const { send, api } = setup({ sentMessageIds: [12, 18] });
    await send("/purgefrom", { reply_to_message: reply, message_id: 11 });
    await send("/purgeto", {
      reply_to_message: { ...reply, message_id: 14 },
      message_id: 17,
    });
    expect(api("deleteMessages")).toEqual([
      { chat_id: group.id, message_ids: [10, 11, 12, 13, 14, 17] },
    ]);
  });
  it("deletes the /purge notice after five seconds without blocking the command", async () => {
    vi.useFakeTimers();
    try {
      const { send, api, lastText } = setup();
      await send("/purge", { reply_to_message: reply });
      expect(lastText()).toBe("Purge complete.");
      expect(api("deleteMessage")).toEqual([]);
      await vi.advanceTimersByTimeAsync(4999);
      expect(api("deleteMessage")).toEqual([]);
      await vi.advanceTimersByTimeAsync(1);
      expect(api("deleteMessage")).toEqual([
        { chat_id: group.id, message_id: 5000 },
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("uses the same batches for /spurge, stays quiet on success, and reports errors", async () => {
    const { send, api, lastText } = setup();
    await send("/spurge", { reply_to_message: reply, message_id: 110 });
    expect(
      api("deleteMessages").map(
        ({ message_ids }) => (message_ids as number[]).length,
      ),
    ).toEqual([100, 1]);
    expect(api("sendMessage")).toEqual([]);
    await send("/spurge");
    expect(lastText()).toContain("first message");
    await send("/spurge", {
      reply_to_message: { ...reply, date: nowSeconds - 48 * 3600 },
    });
    expect(lastText()).toContain("48 hours");
    await send("/spurge", { reply_to_message: reply, message_id: 1010 });
    expect(lastText()).toContain("1000");
    expect(api("deleteMessages")).toHaveLength(2);

    const failure = setup({ failDeleteBatch: 1 });
    using log = vi.spyOn(console, "error").mockImplementation(() => {});
    await failure.send("/spurge", { reply_to_message: reply });
    expect(failure.lastText()).toContain("stopped early");
    expect(log.mock.calls.flat().join(" ")).not.toContain("Bad Request");
  });

  it("deletes only the marked range and the three housekeeping messages, then removes its notice", async () => {
    vi.useFakeTimers();
    try {
      const { send, api, lastText } = setup({ sentMessageIds: [121, 151] });
      await send("/purgefrom", {
        reply_to_message: { ...reply, message_id: 100 },
        message_id: 120,
      });
      expect(lastText()).toBe(
        "Start marked. Reply to the last message with /purgeto.",
      );
      expect(api("deleteMessages")).toEqual([]);
      await send("/purgeto", {
        reply_to_message: { ...reply, message_id: 103 },
        message_id: 150,
      });
      expect(api("deleteMessages")).toEqual([
        { chat_id: group.id, message_ids: [100, 101, 102, 103, 120, 121, 150] },
      ]);
      expect(lastText()).toBe("Purge complete.");
      await vi.advanceTimersByTimeAsync(5000);
      expect(api("deleteMessage")).toEqual([
        { chat_id: group.id, message_id: 151 },
      ]);
      await send("/purgeto", { reply_to_message: reply });
      expect(lastText()).toContain("No start marked");
    } finally {
      vi.useRealTimers();
    }
  });

  it("isolates marks per chat and requesting admin, and requires each stage to have a target", async () => {
    const { send, api, lastText } = setup();
    await send("/purgefrom");
    expect(lastText()).toContain("first message");
    await send("/purgeto");
    expect(lastText()).toContain("last message");
    await send("/purgefrom", { reply_to_message: reply });
    await send("/purgeto", {
      chat: otherGroup,
      reply_to_message: { ...reply, chat: otherGroup },
    });
    expect(lastText()).toContain("No start marked");
    await send("/purgeto", { from: otherAdmin, reply_to_message: reply });
    expect(lastText()).toContain("No start marked");
    expect(api("deleteMessages")).toEqual([]);
  });

  it("rejects an end older than the start and an expired mark", async () => {
    const { send, api, lastText } = setup();
    using clock = vi.spyOn(Date, "now").mockReturnValue(nowSeconds * 1000);
    await send("/purgefrom", { reply_to_message: reply });
    await send("/purgeto", {
      reply_to_message: { ...reply, message_id: 9 },
      message_id: 31,
    });
    expect(lastText()).toContain("before the marked start");
    clock.mockReturnValue((nowSeconds + 600) * 1000);
    await send("/purgeto", { reply_to_message: reply });
    expect(lastText()).toContain("expired");
    expect(api("deleteMessages")).toEqual([]);
  });

  it("counts housekeeping IDs toward the cap and rechecks the marked start's age", async () => {
    const capped = setup({ sentMessageIds: [1401] });
    await capped.send("/purgefrom", {
      reply_to_message: reply,
      message_id: 1400,
    });
    await capped.send("/purgeto", {
      reply_to_message: { ...reply, message_id: 1007 },
      message_id: 1402,
    });
    expect(capped.lastText()).toContain("1000");
    expect(capped.api("deleteMessages")).toEqual([]);

    const aged = setup();
    using clock = vi.spyOn(Date, "now").mockReturnValue(nowSeconds * 1000);
    await aged.send("/purgefrom", {
      reply_to_message: { ...reply, date: nowSeconds - 48 * 3600 },
    });
    expect(aged.lastText()).toContain("48 hours");
    await aged.send("/purgefrom", {
      reply_to_message: { ...reply, date: nowSeconds - 48 * 3600 + 1 },
    });
    clock.mockReturnValue((nowSeconds + 1) * 1000);
    await aged.send("/purgeto", { reply_to_message: reply, message_id: 31 });
    expect(aged.lastText()).toContain("48 hours");
    expect(aged.api("deleteMessages")).toEqual([]);
  });

  it("keeps a newer mark intact when an older end command arrives late", async () => {
    const { send, api, lastText } = setup({ sentMessageIds: [43, 49] });
    await send("/purgefrom", {
      reply_to_message: { ...reply, message_id: 34 },
      message_id: 42,
    });
    await send("/purgeto", {
      reply_to_message: { ...reply, message_id: 37 },
      message_id: 40,
    });
    expect(lastText()).toContain("older than the current start mark");
    expect(api("deleteMessages")).toEqual([]);
    await send("/purgeto", {
      reply_to_message: { ...reply, message_id: 38 },
      message_id: 48,
    });
    expect(api("deleteMessages")).toEqual([
      { chat_id: group.id, message_ids: [34, 35, 36, 37, 38, 42, 43, 48] },
    ]);
  });

  it("rejects extra arguments and requires personal admin identity for the two-step flow", async () => {
    const { send, api, lastText } = setup();
    for (const command of ["/spurge", "/purgefrom", "/purgeto"]) {
      await send(command + " extra", { reply_to_message: reply });
      expect(lastText()).toBe(`Use ${command} without arguments.`);
    }
    await send("/purgefrom", {
      sender_chat: group,
      from: undefined,
      reply_to_message: reply,
    });
    expect(lastText()).toContain("as yourself");
    await send("/purgeto", {
      sender_chat: group,
      from: undefined,
      reply_to_message: reply,
    });
    expect(lastText()).toContain("as yourself");
    expect(api("deleteMessages")).toEqual([]);
  });
});
