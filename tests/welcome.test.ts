import type { ChatMember, Message, Update, User } from "grammy/types";
import { describe, expect, it, vi } from "vitest";
import { createBot } from "../src/bot.ts";
import { MemoryRepository } from "../src/storage/memory.ts";
import { botInfo } from "./bot-info.ts";

const admin: User = { id: 42, is_bot: false, first_name: "Admin" };
const joined: User = { id: 43, is_bot: false, first_name: "*Maya* 🙂" };
const group = { id: -10, type: "supergroup", title: "Study group" } as const;
const second = { ...group, id: -20 };
const privateChat = {
  id: admin.id,
  type: "private",
  first_name: "Admin",
} as const;
const adminRights: Extract<ChatMember, { status: "administrator" }> = {
  status: "administrator",
  user: admin,
  can_be_edited: false,
  is_anonymous: false,
  can_manage_chat: true,
  can_delete_messages: false,
  can_manage_video_chats: false,
  can_restrict_members: false,
  can_promote_members: false,
  can_change_info: true,
  can_invite_users: false,
  can_post_stories: false,
  can_edit_stories: false,
  can_delete_stories: false,
  can_send_welcome_messages: false,
};

function setup(
  options: { caller?: ChatMember; botAdmin?: boolean; failSend?: boolean } = {},
) {
  const repo = new MemoryRepository();
  const calls: { method: string; payload: unknown }[] = [];
  const bot = createBot(
    "123:synthetic_token",
    {
      ownerId: 999,
      repository: repo,
      version: "0.1.0",
      restart: () => {},
    },
    { botInfo },
  );

  bot.api.config.use(async (_prev, method, payload) => {
    calls.push({ method, payload });
    if (method === "getChatMember" && "user_id" in payload) {
      const member: ChatMember =
        payload.user_id === botInfo.id
          ? options.botAdmin === false
            ? { status: "member", user: botInfo }
            : { ...adminRights, user: botInfo, can_change_info: false }
          : (options.caller ?? adminRights);
      return { ok: true, result: member as never };
    }
    if (method === "getChatAdministrators") {
      return { ok: true, result: [{ ...adminRights, is_anonymous: true }] as never };
    }
    if (method.startsWith("send")) {
      if (options.failSend)
        return {
          ok: false,
          error_code: 403,
          description: "private API details",
        };
      return { ok: true, result: { message_id: 100 } as never };
    }
    throw new Error(`Unexpected Telegram method ${method}`);
  });

  let id = 0;
  function send(
    text: string,
    extra: Partial<NonNullable<Update["message"]>> = {},
  ) {
    id++;
    return bot.handleUpdate({
      update_id: id,
      message: {
        message_id: id,
        date: 1,
        chat: group,
        from: admin,
        text,
        entities: [
          {
            type: "bot_command",
            offset: 0,
            length: text.split(/\s/)[0].length,
          },
        ],
        ...extra,
      },
    });
  }

  function join(
    oldMember: ChatMember = { status: "left", user: joined },
    newMember: ChatMember = { status: "member", user: joined },
    chat = group,
  ) {
    return bot.handleUpdate({
      update_id: ++id,
      chat_member: {
        chat,
        from: admin,
        date: 1,
        old_chat_member: oldMember,
        new_chat_member: newMember,
      },
    });
  }

  const replies = () => calls.filter(({ method }) => method.startsWith("send"));
  return { bot, calls, join, replies, repo, send };
}

describe("welcomes", () => {
  it("saves the Greetings example, shows a preview, and greets the joined user when enabled", async () => {
    const { send, replies, join } = setup();
    await send("/setwelcome Hello {first}, welcome to {chatname}.");
    await join();
    expect(replies()).toHaveLength(1);
    await send("/welcome");
    expect(replies().slice(-2)).toMatchObject([
      { payload: { text: "Welcomes are off. Preview of the custom welcome." } },
      {
        payload: { text: "Hello Admin, welcome to Study group.", entities: [] },
      },
    ]);
    await send("/welcome on");
    await join();
    expect(replies().at(-1)).toMatchObject({
      method: "sendMessage",
      payload: {
        chat_id: group.id,
        text: "Hello *Maya* 🙂, welcome to Study group.",
        entities: [],
      },
    });
  });

  it("renders the documented button example as a Telegram URL button and mention", async () => {
    const { send, join, replies } = setup();
    await send("/welcome on");
    await send(
      "/setwelcome Hello {mention}. Please read the guide. [Open guide](buttonurl://example.com)",
    );
    await join();
    const message = replies().at(-1);
    expect(message).toMatchObject({
      method: "sendMessage",
      payload: {
        text: "Hello *Maya* 🙂. Please read the guide. ",
        entities: [
          {
            type: "text_mention",
            offset: 6,
            length: joined.first_name.length,
            user: joined,
          },
        ],
        reply_markup: {
          inline_keyboard: [
            [{ text: "Open guide", url: "https://example.com" }],
          ],
        },
      },
    });
    expect(message?.payload).not.toHaveProperty("parse_mode");
  });

  it("renders a welcome variant using the separator in the Formatting example", async () => {
    const { send, join, replies } = setup();
    const draw = vi.spyOn(Math, "random").mockReturnValue(0.75);
    try {
      await send("/welcome on");
      await send("/setwelcome Hello {first}.\n%%%\nGood to see you, {first}.");
      await join();
      expect(replies().at(-1)).toMatchObject({
        payload: { text: "Good to see you, *Maya* 🙂." },
      });
    } finally {
      draw.mockRestore();
    }
  });

  it("keeps native formatting from a command or replied text and shifts offsets", async () => {
    const { send, repo } = setup();
    const text = "/setwelcome  🙂 Hi";
    await send(text, {
      entities: [
        { type: "bot_command", offset: 0, length: 11 },
        { type: "bold", offset: text.indexOf("Hi"), length: 2 },
      ],
    });
    expect((await repo.getWelcome(group.id)).source).toMatchObject({
      text: "🙂 Hi",
      entities: [{ type: "bold", offset: 3, length: 2 }],
    });

    await send("/setwelcome", {
      reply_to_message: {
        message_id: 500,
        date: 1,
        chat: group,
        text: "Hello",
        reply_to_message: undefined,
        entities: [{ type: "italic", offset: 0, length: 5 }],
      },
    });
    expect((await repo.getWelcome(group.id)).source).toMatchObject({
      text: "Hello",
      entities: [{ type: "italic", offset: 0, length: 5 }],
    });
  });

  it("stores a replied photo and sends its caption, native entities, buttons, and spoiler setting", async () => {
    const { send, join, replies } = setup();
    const caption =
      "Hi {first}{mediaspoiler}{protect}{nonotif}[Site](buttonurl://example.com)";
    const photo: Message.PhotoMessage & { reply_to_message: undefined } = {
      message_id: 500,
      date: 1,
      chat: group,
      caption,
      reply_to_message: undefined,
      caption_entities: [{ type: "bold", offset: 0, length: 10 }],
      photo: [
        {
          file_id: "large-photo",
          file_unique_id: "large",
          width: 500,
          height: 500,
        },
        {
          file_id: "small-photo",
          file_unique_id: "small",
          width: 100,
          height: 100,
        },
      ],
    };
    await send("/welcome on");
    await send("/setwelcome", { reply_to_message: photo });
    await join();

    expect(replies().at(-1)).toMatchObject({
      method: "sendPhoto",
      payload: {
        photo: "large-photo",
        caption: "Hi *Maya* 🙂",
        caption_entities: [
          { type: "bold", offset: 0, length: "Hi *Maya* 🙂".length },
        ],
        has_spoiler: true,
        protect_content: true,
        disable_notification: true,
        reply_markup: {
          inline_keyboard: [[{ text: "Site", url: "https://example.com" }]],
        },
      },
    });
    expect(replies().at(-1)?.payload).not.toHaveProperty(
      "link_preview_options",
    );
  });

  it("resets the custom text, keeps the toggle, and scopes all settings to their chat", async () => {
    const { send, join, repo, replies } = setup();
    await send("/setwelcome First");
    await send("/welcome on");
    await send("/setwelcome Second", { chat: second });
    await send("/welcome on", { chat: second });
    await send("/resetwelcome");
    await join();
    expect(replies().at(-1)).toMatchObject({
      payload: { text: "Welcome to Study group, *Maya* 🙂." },
    });
    expect(await repo.getWelcome(second.id)).toMatchObject({
      enabled: true,
      source: { text: "Second" },
    });
    await send("/welcome off");
    const before = replies().length;
    await join();
    expect(replies()).toHaveLength(before);
  });

  it("ignores service messages and non-join transitions, including restricted membership", async () => {
    const { send, bot, join, replies } = setup();
    await send("/welcome on");
    const before = replies().length;
    const restricted = (is_member: boolean): ChatMember => ({
      status: "restricted",
      user: joined,
      is_member,
      until_date: 0,
      can_send_messages: false,
      can_send_audios: false,
      can_send_documents: false,
      can_send_photos: false,
      can_send_videos: false,
      can_send_video_notes: false,
      can_send_voice_notes: false,
      can_send_polls: false,
      can_send_other_messages: false,
      can_add_web_page_previews: false,
      can_change_info: false,
      can_invite_users: false,
      can_pin_messages: false,
      can_manage_topics: false,
      can_edit_tag: false,
      can_react_to_messages: false,
    });
    await bot.handleUpdate({
      update_id: 100,
      message: {
        message_id: 100,
        date: 1,
        chat: group,
        from: admin,
        new_chat_members: [joined],
      },
    });
    await join(
      { status: "member", user: joined },
      { ...adminRights, user: joined },
    );
    await join(restricted(true), { status: "member", user: joined });
    await join(
      { status: "member", user: joined },
      { status: "left", user: joined },
    );
    await join(restricted(false), restricted(false));
    expect(replies()).toHaveLength(before);
    await join(restricted(false), restricted(true));
    expect(replies()).toHaveLength(before + 1);
  });

  it.each<[ChatMember]>([
    [{ status: "member", user: admin }],
    [{ ...adminRights, can_change_info: false }],
  ])("denies a caller without Change group info", async (caller) => {
    const { send, repo, replies } = setup({ caller });
    await send("/welcome on");
    expect(replies().at(-1)).toMatchObject({
      payload: {
        text: 'You need the "Change group info" admin right to do that.',
      },
    });
    expect(await repo.getWelcome(group.id)).toEqual({ enabled: false });
  });

  it("requires the bot to be an admin, rejects private chats and other channels, and accepts anonymous group admins", async () => {
    const inactive = setup({ botAdmin: false });
    await inactive.send("/welcome on");
    expect(inactive.replies().at(-1)).toMatchObject({
      payload: { text: "Make me a group admin so I can see new members join." },
    });

    const { send, replies, calls, repo } = setup();
    await send("/welcome", { chat: privateChat });
    await send("/welcome on", {
      sender_chat: { type: "channel", id: -90, title: "Other" },
    });
    expect(replies()).toMatchObject([
      { payload: { text: "Use this command in a group." } },
      {
        payload: {
          text: 'You need the "Change group info" admin right to do that.',
        },
      },
    ]);
    expect(
      calls.filter(({ method }) => method === "getChatMember"),
    ).toHaveLength(0);
    await send("/welcome on", { sender_chat: group });
    expect(await repo.getWelcome(group.id)).toEqual({ enabled: true });
    expect(
      calls.filter(({ method }) => method === "getChatMember"),
    ).toHaveLength(1);
  });

  it("rejects bad arguments and invalid buttons before changing the saved template", async () => {
    const { send, repo, replies } = setup();
    await send("/setwelcome Saved");
    await send("/setwelcome");
    await send("/welcome maybe");
    await send("/resetwelcome extra");
    await send("/setwelcome Hi[Bad](buttonurl://javascript:bad)");
    expect(
      replies()
        .slice(1)
        .map(({ payload }) => (payload as { text: string }).text),
    ).toEqual([
      "Send /setwelcome with text or reply to a text or media message.",
      "Use /welcome, /welcome on, or /welcome off.",
      "Use /resetwelcome without arguments.",
      "Use an HTTP, HTTPS, or Telegram URL for buttons.",
    ]);
    expect(await repo.getWelcome(group.id)).toMatchObject({
      source: { text: "Saved" },
    });
  });

  it("logs a failed send without posting another message or logging Telegram error details", async () => {
    const { join, replies, repo } = setup({ failSend: true });
    await repo.setWelcomeEnabled(group.id, true);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await join();
      expect(replies()).toHaveLength(1);
      expect(log).toHaveBeenCalledOnce();
      expect(log.mock.calls.flat().join(" ")).not.toContain(
        "private API details",
      );
    } finally {
      log.mockRestore();
    }
  });
});
