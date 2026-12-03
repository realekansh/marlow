import type { ChatMember, Message, Update, User } from "grammy/types";
import { describe, expect, it, vi } from "vitest";
import { createBot } from "../src/bot.ts";
import { MemoryRepository } from "../src/storage/memory.ts";
import { botInfo } from "./bot-info.ts";

const owner: User = { id: 42, is_bot: false, first_name: "Admin" };
const user: User = { id: 43, is_bot: false, first_name: "Maya" };
const group = {
  type: "supergroup",
  id: -1001234567890,
  title: "Group A",
} as const;
const other = { ...group, id: -1001234567891, title: "Group B" };
const dm = {
  type: "private",
  id: user.id,
  first_name: user.first_name,
} as const;

function setup(botAdmin = true) {
  const repository = new MemoryRepository();
  const bot = createBot(
    "123:synthetic_token",
    {
      ownerId: owner.id,
      repository,
      version: "0.1.0",
      restart: () => {},
    },
    { botInfo },
  );
  const calls: { method: string; payload: unknown }[] = [];
  let id = 0;

  bot.api.config.use(async (_prev, method, payload) => {
    calls.push({ method, payload });
    if (method === "getChatMember" && "user_id" in payload) {
      const member: ChatMember =
        payload.user_id === owner.id ||
        (payload.user_id === botInfo.id && botAdmin)
          ? {
              status: "creator",
              user: payload.user_id === owner.id ? owner : botInfo,
              is_anonymous: false,
            }
          : {
              status: "member",
              user: payload.user_id === botInfo.id ? botInfo : user,
            };
      return { ok: true, result: member as never };
    }
    if (method === "getChatAdministrators")
      return { ok: true, result: [{ status: "creator", user: owner, is_anonymous: true }] as never };
    if (method === "sendMessage" || method === "sendPhoto")
      return { ok: true, result: { message_id: 100 } as never };
    throw new Error(`Unexpected Telegram method ${method}`);
  });

  function message(
    text: string,
    extra: Partial<NonNullable<Update["message"]>> = {},
  ): NonNullable<Update["message"]> {
    return {
      chat: group,
      date: 1,
      message_id: ++id,
      from: owner,
      text,
      entities: text.startsWith("/")
        ? [
            {
              type: "bot_command",
              offset: 0,
              length: text.split(/\s/)[0].length,
            },
          ]
        : [],
      ...extra,
    };
  }

  function send(text: string, extra?: Partial<NonNullable<Update["message"]>>) {
    return bot.handleUpdate({
      update_id: id + 1,
      message: message(text, extra),
    });
  }

  const sends = () => calls.filter(({ method }) => method.startsWith("send"));
  const last = () => sends().at(-1)?.payload as Record<string, unknown>;
  return { bot, calls, last, message, repository, send, sends };
}

describe("Filters", () => {
  it("puts trigger text in copyable code and escapes HTML", async () => {
    const { send, last } = setup();
    await send('/filter "<b>&" Reply');
    await send("/filters", { from: user });
    expect(last()).toMatchObject({
      parse_mode: "HTML",
      text: "<b>Filters</b>\n<code>&lt;b&gt;&amp;</code>",
    });
  });
  it("uses the documented English commands, folds case, and matches whole words", async () => {
    const { send, last, sends } = setup();
    await send("/filter hello Hello {first}.");
    const before = sends().length;
    await send("othello hello2 _hello hello_world", { from: user });
    expect(sends()).toHaveLength(before);
    await send("Said HELLO!", { from: user });
    expect(last()).toMatchObject({
      text: "Hello Maya.",
      reply_parameters: { message_id: 3 },
      entities: [],
    });
    await send("/filters", { from: user });
    expect(last().text).toBe("<b>Filters</b>\n<code>hello</code>");
  });

  it("treats Hindi letters and vowel marks as word constituents", async () => {
    const { send, last, sends } = setup();
    await send("/filter नमस्ते स्वागत है।");
    const before = sends().length;
    await send("अनमस्ते नमस्तेजी नमस्तेा नमस्ते१", { from: user });
    expect(sends()).toHaveLength(before);
    await send("दोस्त, नमस्ते।", { from: user });
    expect(last().text).toBe("स्वागत है।");
  });

  it("uses the longest matching quoted trigger and removes it with the same syntax", async () => {
    const { send, last, sends } = setup();
    await send("/filter morning Short");
    await send('/filter "good morning" Good morning, {first}.');
    const before = sends().length;
    await send("GOOD MORNING, good morning", { from: user });
    expect(sends()).toHaveLength(before + 1);
    expect(last().text).toBe("Good morning, Maya.");
    await send('/stop "GOOD MORNING"');
    expect(last().text).toBe("Filter removed.");
    await send("/filters");
    expect(last().text).toBe("<b>Filters</b>\n<code>morning</code>");
  });

  it("treats regex punctuation as literal, including brackets and plus signs", async () => {
    const { send, last, sends } = setup();
    await send('/filter "[a.b] c++" Literal');
    const before = sends().length;
    await send("[axb] cc; x[a.b] c++z", { from: user });
    expect(sends()).toHaveLength(before);
    await send("Try [A.B] C++.", { from: user });
    expect(last().text).toBe("Literal");
  });

  it("preserves native formatting after a quoted trigger and supports media replies and caption triggers", async () => {
    const { bot, message, send, last } = setup();
    const command = '/filter "good morning" 🙂 Hi';
    await send(command, {
      entities: [
        { type: "bot_command", offset: 0, length: 7 },
        { type: "italic", offset: command.indexOf("Hi"), length: 2 },
      ],
    });
    await send("good morning", { chat: other, from: user });
    expect(last().text).toBe('Saved filter "good morning".');
    const photo: Message.PhotoMessage & { reply_to_message: undefined } = {
      chat: group,
      date: 1,
      message_id: 500,
      caption: "Hi {first}{protect}",
      caption_entities: [{ type: "bold", offset: 0, length: 10 }],
      photo: [
        {
          file_id: "photo-id",
          file_unique_id: "photo-key",
          width: 80,
          height: 60,
        },
      ],
      reply_to_message: undefined,
    };
    await send('/filter "photo please"', { reply_to_message: photo });
    const incoming = {
      ...photo,
      chat: group,
      message_id: message("").message_id,
      from: user,
      caption: "Photo please!",
      caption_entities: [],
    };
    await bot.handleUpdate({ update_id: 88, message: incoming });
    expect(last()).toMatchObject({
      photo: "photo-id",
      caption: "Hi Maya",
      protect_content: true,
      caption_entities: [{ type: "bold", offset: 0, length: 7 }],
      reply_parameters: { message_id: incoming.message_id },
    });
    expect(last()).not.toHaveProperty("parse_mode");

    await send(command, {
      chat: other,
      entities: [
        { type: "bot_command", offset: 0, length: 7 },
        { type: "italic", offset: command.indexOf("Hi"), length: 2 },
      ],
    });
    await send("good morning", { chat: other, from: user });
    expect(last()).toMatchObject({
      text: "🙂 Hi",
      entities: [{ type: "italic", offset: 3, length: 2 }],
    });
  });

  it("ignores commands, edited messages, bots and private chats while leaving Notes and later handlers reachable", async () => {
    const { bot, message, send, last, sends } = setup();
    const later = vi.fn();
    bot.hears("hello", () => {
      later();
    });
    await send("/filter hello Filter reply");
    await send("/filter rules Should not replace notes");
    await send("/save rules Note reply");
    const before = sends().length;
    await send("/unknown hello", { from: user });
    await send("a hello /unknown", {
      from: user,
      entities: [{ type: "bot_command", offset: 8, length: 8 }],
    });
    await send("hello", { from: botInfo });
    await send("hello", { chat: dm, from: user });
    await bot.handleUpdate({
      update_id: 50,
      edited_message: { ...message("hello", { from: user }), edit_date: 2 },
    });
    expect(sends()).toHaveLength(before);
    const earlierCalls = later.mock.calls.length;
    await send("#rules", { from: user });
    expect(last().text).toBe("Note reply");
    await send("/get rules", { from: user });
    expect(last().text).toBe("Note reply");
    await send("hello", { from: user });
    expect(last().text).toBe("Filter reply");
    expect(later).toHaveBeenCalledTimes(earlierCalls + 1);
  });

  it("limits replies per chat and keeps separate chats independent", async () => {
    using clock = vi.spyOn(performance, "now").mockReturnValue(1_000);
    const { send, last, sends } = setup();
    await send("/filter hi One");
    await send("/filter bye Two");
    await send("/filter hi Three", { chat: other });
    await send("hi");
    expect(last().text).toBe("One");
    const before = sends().length;
    clock.mockReturnValue(2_999);
    await send("bye");
    expect(sends()).toHaveLength(before);
    await send("hi", { chat: other });
    expect(last().text).toBe("Three");
    clock.mockReturnValue(3_000);
    await send("bye");
    expect(last().text).toBe("Two");
  });

  it("reserves the cooldown while a reply is in flight", async () => {
    using clock = vi.spyOn(performance, "now").mockReturnValue(1_000);
    const { bot, send, sends } = setup();
    await send("/filter hi Reply");
    const pending = Promise.withResolvers<void>();
    const started = Promise.withResolvers<void>();
    bot.api.config.use(async (prev, method, payload, signal) => {
      if (
        method === "sendMessage" &&
        "text" in payload &&
        payload.text === "Reply"
      ) {
        started.resolve();
        await pending.promise;
      }
      return prev(method, payload, signal);
    });
    const first = send("hi");
    await started.promise;
    clock.mockReturnValue(4_000);
    try {
      await send("hi");
      expect(sends()).toHaveLength(1);
    } finally {
      pending.resolve();
      await first;
    }
    expect(sends()).toHaveLength(2);
  });

  it("denies mutations without rights, accepts anonymous admins, and rejects invalid arguments", async () => {
    const { send, last } = setup();
    await send("/filter hi No", { from: user });
    expect(last().text).toContain("Change group info");
    await send("/filter hi No", { sender_chat: { ...group, id: -90 } });
    expect(last().text).toContain("Change group info");
    await send("/filter hi Yes", { sender_chat: group });
    await send("/stop hi", { from: user });
    expect(last().text).toContain("Change group info");
    for (const command of [
      "/filter",
      '/filter "bad',
      '/filter "bad"suffix reply',
      "/filter hi",
      "/stop hi extra",
      "/filters extra",
    ]) {
      await send(command);
      expect(last().text).toMatch(/^(Use |Add )/);
    }
    await send("/filter bad Reply[Link](buttonurl://javascript:bad)");
    expect(last().text).toContain("HTTP");
    await send("/filters", { from: user });
    expect(last().text).toBe("<b>Filters</b>\n<code>hi</code>");
    const noAdmin = setup(false);
    await noAdmin.send("/filter hi No");
    expect(noAdmin.last().text).toContain("Make me a group admin");
  });
});
