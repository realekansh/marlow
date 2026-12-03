import type { ChatMember, Message, Update, User } from "grammy/types";
import { describe, expect, it, vi } from "vitest";
import { createBot } from "../src/bot.ts";
import { createNoteLinkCodec } from "../src/core/note-links.ts";
import { MemoryRepository } from "../src/storage/memory.ts";
import { botInfo } from "./bot-info.ts";

const owner: User = { id: 42, is_bot: false, first_name: "Admin" };
const member: User = { id: 43, is_bot: false, first_name: "Member" };
const group = {
  type: "supergroup",
  id: -1001234567890,
  title: "Group A",
} as const;
const other = { ...group, id: -1001234567891, title: "Group B" };
const dm = {
  type: "private",
  id: member.id,
  first_name: member.first_name,
} as const;
const adminMember = (user: User): ChatMember => ({
  status: "creator",
  user,
  is_anonymous: false,
});

function setup() {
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
  const memberships = new Map<number, ChatMember>([
    [group.id, { status: "member", user: member }],
  ]);
  const read = vi.spyOn(repository, "getNote");
  let id = 0;

  bot.api.config.use(async (_prev, method, payload) => {
    calls.push({ method, payload });
    if (
      method === "getChatMember" &&
      "user_id" in payload &&
      "chat_id" in payload
    ) {
      if (payload.user_id === botInfo.id)
        return { ok: true, result: adminMember(botInfo) as never };
      if (payload.user_id === owner.id)
        return { ok: true, result: adminMember(owner) as never };
      const membership = memberships.get(Number(payload.chat_id));
      return {
        ok: true,
        result: (membership ?? { status: "left", user: member }) as never,
      };
    }
    if (method === "getChat" && "chat_id" in payload) {
      return {
        ok: true,
        result: (payload.chat_id === group.id ? group : other) as never,
      };
    }
    if (method === "getChatAdministrators")
      return { ok: true, result: [{ status: "creator", user: owner, is_anonymous: true }] as never };
    if (method === "sendMessage" || method === "sendPhoto") {
      return { ok: true, result: { message_id: 100 } as never };
    }
    throw new Error(`Unexpected Telegram request ${method}`);
  });

  function send(
    text: string,
    extra: Partial<NonNullable<Update["message"]>> = {},
  ) {
    return bot.handleUpdate({
      update_id: ++id,
      message: {
        chat: group,
        date: 1,
        message_id: id,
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
      },
    });
  }

  function join() {
    return bot.handleUpdate({
      update_id: ++id,
      chat_member: {
        chat: group,
        date: 1,
        from: owner,
        old_chat_member: { status: "left", user: member },
        new_chat_member: { status: "member", user: member },
      },
    });
  }

  function last() {
    return calls.findLast(({ method }) => method.startsWith("send"))
      ?.payload as {
      chat_id: number;
      text?: string;
      reply_markup?: { inline_keyboard: { url: string }[][] };
    };
  }

  function lastLink() {
    return new URL(
      last().reply_markup!.inline_keyboard[0][0].url,
    ).searchParams.get("start")!;
  }

  return {
    bot,
    calls,
    join,
    last,
    lastLink,
    memberships,
    read,
    repository,
    send,
  };
}

describe("Notes commands", () => {
  it("supports the documented rules example, case-insensitive names, lists, and deletion", async () => {
    const { send, last } = setup();
    await send("/save Rules Be polite and stay on topic.");
    await send("#rules", { from: member });
    expect(last().text).toBe("Be polite and stay on topic.");
    await send("/get RULES", { from: member });
    expect(last().text).toBe("Be polite and stay on topic.");
    await send("/notes", { from: member });
    expect(last().text).toBe("<b>Notes</b>\n<code>#rules</code>");
    await send("/clear RULES");
    expect(last().text).toBe("Note removed.");
    await send("/get rules");
    expect(last().text).toBe("That note was not found.");
  });

  it("stores media, caption entities, and fillings through a reply", async () => {
    const { send, last } = setup();
    const photo: Message.PhotoMessage & { reply_to_message: undefined } = {
      chat: group,
      date: 1,
      message_id: 80,
      caption: "Hi {first}",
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
    await send("/save pic", { reply_to_message: photo });
    await send("#pic", { from: member });
    expect(last()).toMatchObject({
      photo: "photo-id",
      caption: "Hi Member",
      caption_entities: [{ type: "bold", offset: 0, length: 9 }],
    });
    expect(last()).not.toHaveProperty("parse_mode");
  });

  it("shifts native formatting past the command and name", async () => {
    const { send, last } = setup();
    const text = "/save@Test_Group_Bot hello  🙂 Hi";
    await send(text, {
      entities: [
        { type: "bot_command", offset: 0, length: text.indexOf(" ") },
        { type: "italic", offset: text.indexOf("Hi"), length: 2 },
      ],
    });
    await send("/get hello");
    expect(last()).toMatchObject({
      text: "🙂 Hi",
      entities: [{ type: "italic", offset: 3, length: 2 }],
    });
  });

  it("denies mutations for non-admins and other sender chats, allows anonymous group admins, and rejects bad input", async () => {
    const { send, last, repository } = setup();
    await send("/save sample secret", { from: member });
    expect(last().text).toContain("Change group info");
    await send("/save sample secret", { sender_chat: { ...group, id: -11 } });
    expect(last().text).toContain("Change group info");
    await send("/save sample secret", { sender_chat: group });
    await send("/clear sample", { from: member });
    expect(last().text).toContain("Change group info");
    for (const text of [
      "/save",
      "/save bad.name hello",
      "/save " + "X".repeat(33),
      "/get sample extra",
      "/clear sample extra",
      "/notes extra",
    ]) {
      await send(text);
      expect(last().text).toMatch(/^(Use |Note names )/);
    }
    await send("/save sample", {});
    expect(last().text).toContain("reply to a text or media message");
    await send("/save sample Hi[bad](buttonurl://javascript:x)");
    expect(last().text).toContain("HTTP");
    expect(await repository.getNote(group.id, "sample")).toMatchObject({
      text: "secret",
    });
  });

  it("isolates get, hashtag lookup, listing, overwrite, and deletion by group", async () => {
    const { send, last } = setup();
    await send("/save shared Group B text", { chat: other });
    await send("/get shared");
    expect(last().text).toBe("That note was not found.");
    await send("#shared");
    expect(last().text).toBe("That note was not found.");
    await send("/notes");
    expect(last().text).toBe("<b>Notes</b>\nNo notes saved in this group.");
    await send("/save SHARED Group A text");
    await send("#shared");
    expect(last().text).toBe("Group A text");
    await send("/clear shared");
    await send("#shared", { chat: other });
    expect(last().text).toBe("Group B text");
    await send("/get shared", { chat: dm, from: member });
    expect(last().text).toBe("Use this command in a group.");
  });
});

describe("Private note links", () => {
  it("round-trips the longest note name within the start payload limit", () => {
    const codec = createNoteLinkCodec("test-secret");
    const chatId = -Number.MAX_SAFE_INTEGER;
    const name = "_" + "z".repeat(30) + "-";
    const payload = codec.encode(chatId, name);
    expect(payload).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
    expect(codec.decode(payload)).toEqual({ chatId, name });
    expect(
      createNoteLinkCodec("different-secret").decode(payload),
    ).toBeUndefined();
  });

  it("opens a welcome button for a current member and renders in the source group's context", async () => {
    const { calls, join, last, lastLink, send } = setup();
    await send("/save rules Rules for {chatname}, {first}.");
    await send("/setwelcome Hello {first}. [Rules](buttonurl://#rules)");
    await send("/welcome on");
    await join();
    const payload = lastLink();
    expect(payload).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
    calls.length = 0;
    await send(`/start ${payload}`, { chat: dm, from: member });
    expect(calls[0]).toMatchObject({
      method: "getChatMember",
      payload: { chat_id: group.id, user_id: member.id },
    });
    expect(last()).toMatchObject({
      chat_id: dm.id,
      text: "Rules for Group A, Member.",
    });
  });

  it("denies a real link from another group to a user who belongs only to this group", async () => {
    const { calls, last, lastLink, read, send } = setup();
    await send("/save rules Group B text", { chat: other });
    await send("/save guide Read this first. [Rules](buttonurl://#rules)", {
      chat: other,
    });
    await send("/get guide", { chat: other });
    const payload = lastLink();
    read.mockClear();
    calls.length = 0;

    await send(`/start ${payload}`, { chat: dm, from: member });

    expect(calls[0]).toMatchObject({
      method: "getChatMember",
      payload: { chat_id: other.id, user_id: member.id },
    });
    expect(read).not.toHaveBeenCalled();
    expect(last().text).toBe(
      "You need to be a member of the source group to open this note.",
    );
  });

  it("rejects tampered chat IDs and note names even for a user who belongs to both groups", async () => {
    const { calls, last, lastLink, memberships, read, send } = setup();
    memberships.set(other.id, { status: "member", user: member });
    await send("/save rules Private text A");
    await send("/save rules Private text B", { chat: other });
    await send("/save staff Staff text A");
    await send("/save guide Read this first. [Rules](buttonurl://#rules)");
    await send("/get guide");
    const payload = lastLink();
    const otherChat = Buffer.alloc(8);
    otherChat.writeBigInt64BE(BigInt(other.id));
    const attempts = [
      `n_${otherChat.toString("base64url")}${payload.slice(13)}`,
      payload.replace("_rules_", "_staff_"),
      `note_${other.id}_rules`,
    ];
    for (const attempt of attempts) {
      calls.length = 0;
      read.mockClear();
      await send(`/start ${attempt}`, { chat: dm, from: member });
      expect(last().text).toBe("This note link is invalid.");
      expect(read).not.toHaveBeenCalled();
      expect(calls.map(({ method }) => method)).toEqual(["sendMessage"]);
    }
  });

  it("checks membership before loading the note on every use, and never opens a link in a group", async () => {
    const { calls, last, lastLink, memberships, read, send } = setup();
    await send("/save rules Private text A");
    await send("/save menu Open[Rules](buttonurl://#rules)");
    await send("/get menu");
    const payload = lastLink();
    read.mockClear();
    await send(`/start ${payload}`, { chat: other, from: member });
    expect(last().text).toBe("Open note links in a private chat with me.");
    expect(read).not.toHaveBeenCalled();
    await send(`/start ${payload}`, { chat: dm, from: member });
    expect(last().text).toBe("Private text A");
    read.mockClear();
    calls.length = 0;
    memberships.delete(group.id);
    await send(`/start ${payload}`, { chat: dm, from: member });
    expect(last().text).toBe(
      "You need to be a member of the source group to open this note.",
    );
    expect(read).not.toHaveBeenCalled();
    expect(calls.map(({ method }) => method)).toEqual([
      "getChatMember",
      "sendMessage",
    ]);
  });

  it("fails closed when Telegram cannot verify a member", async () => {
    const { bot, last, lastLink, read, send } = setup();
    await send("/save rules Secret");
    await send("/save menu [Rules](buttonurl://#rules)Open");
    await send("/get menu");
    const payload = lastLink();
    bot.api.config.use(async (prev, method, params, signal) =>
      method === "getChatMember"
        ? { ok: false, error_code: 403, description: "private error detail" }
        : prev(method, params, signal),
    );
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      read.mockClear();
      await send(`/start ${payload}`, { chat: dm, from: member });
      expect(last().text).toBe(
        "I could not verify your membership in the source group.",
      );
      expect(read).not.toHaveBeenCalled();
      expect(log.mock.calls.flat().join(" ")).not.toContain(
        "private error detail",
      );
    } finally {
      log.mockRestore();
    }
  });
});
