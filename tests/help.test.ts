import type { InlineKeyboardMarkup, Message, Update, User } from "grammy/types";
import { describe, expect, it, vi } from "vitest";
import { createBot } from "../src/bot.ts";
import {
  groupAdminCommands,
  groupCommands,
  publicCommands,
} from "../src/core/commands.ts";
import { MemoryRepository } from "../src/storage/memory.ts";
import { botInfo } from "./bot-info.ts";

const member: User = { id: 43, is_bot: false, first_name: "Member" };
const owner: User = { id: 42, is_bot: false, first_name: "Owner" };
const privateChat = {
  id: member.id,
  type: "private",
  first_name: member.first_name,
} as const;
const groups = [
  { id: -10, type: "group", title: "Test group" },
  { id: -20, type: "supergroup", title: "Test supergroup" },
] as const;

function setup(editError?: string) {
  const calls: { method: string; payload: unknown }[] = [];
  const bot = createBot(
    "123:synthetic_token",
    {
      ownerId: owner.id,
      repository: new MemoryRepository(),
      version: "0.1.0",
      restart: () => {
        throw new Error("Help must not restart the bot");
      },
    },
    { botInfo: { ...botInfo, first_name: "Bot <Test> & Guide" } },
  );
  bot.api.config.use(async (_prev, method, payload) => {
    if (method === "getChat")
      return { ok: true, result: { ...owner, type: "private" } as never };
    calls.push({ method, payload });
    if (method === "answerCallbackQuery")
      return { ok: true, result: true as never };
    if (method === "editMessageText" && editError) {
      return { ok: false, error_code: 400, description: editError };
    }
    if (method === "sendMessage" || method === "editMessageText") {
      return { ok: true, result: { message_id: 100 } as never };
    }
    throw new Error(`Unexpected API method ${method}`);
  });

  let id = 0;
  function send(
    text: string,
    chat: NonNullable<Update["message"]>["chat"] = privateChat,
    from = member,
  ) {
    id++;
    const update: Update = {
      update_id: id,
      message: {
        chat,
        from,
        message_id: id,
        date: 1,
        text,
        entities: [
          { type: "bot_command", offset: 0, length: text.split(" ")[0].length },
        ],
      },
    };
    return bot.handleUpdate(update);
  }

  function press(
    data: string,
    chat: Message.TextMessage["chat"] = privateChat,
    from = member,
  ) {
    id++;
    return bot.handleUpdate({
      update_id: id,
      callback_query: {
        id: String(id),
        data,
        from,
        chat_instance: "test-chat",
        message: {
          message_id: 100,
          from: botInfo,
          date: 1,
          chat,
          text: "Help page",
        },
      },
    });
  }

  return { bot, calls, send, press };
}

describe("help menu", () => {
  it.each(["/help", "/start help", "/help@TEST_GROUP_BOT"])(
    "opens Main in private via %s",
    async (text) => {
      const { send, calls } = setup();
      await send(text);
      expect(calls).toEqual([
        {
          method: "sendMessage",
          payload: expect.objectContaining({
            text: expect.stringContaining(
              '<b>Bot &lt;Test&gt; &amp; Guide</b>\n\nI am the personal assistant to <a href="tg://user?id=42">Owner</a>.',
            ),
            parse_mode: "HTML",
            link_preview_options: { is_disabled: true },
            reply_markup: {
              inline_keyboard: [
                [
                  { text: "Greetings", callback_data: "help:greetings" },
                  { text: "Notes", callback_data: "help:notes" },
                ],
                [
                  { text: "Filters", callback_data: "help:filters" },
                  { text: "Formatting", callback_data: "help:formatting" },
                ],
                [
                  { text: "Pins", callback_data: "help:pins" },
                  { text: "Purges", callback_data: "help:purges" },
                ],
                [
                  { text: "Access", callback_data: "help:access" },
                  { text: "Misc", callback_data: "help:misc" },
                ],
              ],
            },
          }),
        },
      ]);
    },
  );

  it.each(groups)(
    "links group and supergroup help to the private chat",
    async (chat) => {
      const { send, calls } = setup();
      await send("/help misc", chat);
      expect(calls).toEqual([
        {
          method: "sendMessage",
          payload: expect.objectContaining({
            chat_id: chat.id,
            text: expect.stringContaining(
              "Open the help guide in private chat.",
            ),
            reply_markup: {
              inline_keyboard: [
                [
                  {
                    text: "Open help",
                    url: "https://t.me/test_group_bot?start=help",
                  },
                ],
              ],
            },
          }),
        },
      ]);
    },
  );

  it("shows a greeting and opens Main by editing the greeting", async () => {
    const { send, press, calls } = setup();
    await send("/start");
    expect(calls[0]).toMatchObject({
      method: "sendMessage",
      payload: {
        text: expect.stringContaining("I am the personal assistant"),
        reply_markup: {
          inline_keyboard: [[{ text: "Help", callback_data: "help:main" }]],
        },
      },
    });
    await press("help:main");
    expect(calls.map(({ method }) => method)).toEqual([
      "sendMessage",
      "answerCallbackQuery",
      "editMessageText",
    ]);
    expect(calls.at(-1)).toMatchObject({
      payload: { message_id: 100, text: expect.stringMatching(/^<b>Bot /) },
    });
  });

  it("passes a different start payload to later handlers", async () => {
    const { bot, send, calls } = setup();
    const handled = vi.fn();
    bot.command("start", (ctx) => {
      handled(ctx.match);
    });
    await send("/start note_sample");
    expect(handled).toHaveBeenCalledExactlyOnceWith("note_sample");
    expect(calls).toEqual([]);
  });

  it("opens Misc directly and only lists owner commands for the owner", async () => {
    const { send, calls } = setup();
    await send("/help MISC");
    await send("/help misc", { ...privateChat, id: owner.id }, owner);
    expect(calls[0]).toMatchObject({
      payload: {
        text: expect.stringMatching(
          /^<b>Misc<\/b>[\s\S]*<code>\/alive<\/code>/,
        ),
      },
    });
    expect(calls[0].payload).not.toHaveProperty(
      "text",
      expect.stringContaining("/stats"),
    );
    expect(calls[1]).toMatchObject({
      payload: {
        text: expect.stringMatching(
          /Bot owner only:[\s\S]*<code>\/stats<\/code>[\s\S]*<code>\/restart<\/code>/,
        ),
      },
    });
  });

  it("opens Misc from old General buttons", async () => {
    const { press, calls } = setup();
    await press("help:general");
    expect(calls.at(-1)).toMatchObject({
      method: "editMessageText",
      payload: { text: expect.stringMatching(/^<b>Misc<\/b>/) },
    });
  });

  it.each(["unknown", "__proto__"])(
    "falls back to Main for unavailable topic %s",
    async (topic) => {
      const { send, calls } = setup();
      await send(`/help ${topic}`);
      expect(calls[0]).toMatchObject({
        payload: { text: expect.stringMatching(/^<b>Bot /) },
      });
    },
  );

  it("answers every press and edits the same message when opening Misc and going back", async () => {
    const { press, calls } = setup();
    await press("help:misc");
    await press("help:main");
    expect(calls.map(({ method }) => method)).toEqual([
      "answerCallbackQuery",
      "editMessageText",
      "answerCallbackQuery",
      "editMessageText",
    ]);
    expect(calls[1]).toMatchObject({
      payload: {
        message_id: 100,
        text: expect.stringMatching(/^<b>Misc<\/b>/),
        reply_markup: {
          inline_keyboard: [[{ text: "Back", callback_data: "help:main" }]],
        },
      },
    });
    expect(calls[3]).toMatchObject({
      payload: { message_id: 100, text: expect.stringMatching(/^<b>Bot /) },
    });
  });

  it("opens Greetings directly and returns from Formatting to the originating page", async () => {
    const { send, press, calls } = setup();
    await send("/help greetings");
    expect(calls[0]).toMatchObject({
      payload: {
        text: expect.stringMatching(
          /<code>\/setwelcome &lt;message&gt;<\/code>[\s\S]*Hello \{first\}, welcome to \{chatname\}\./,
        ),
        reply_markup: {
          inline_keyboard: [
            [
              { text: "Back", callback_data: "help:main" },
              {
                text: "Formatting",
                callback_data: "help:formatting:greetings",
              },
            ],
          ],
        },
      },
    });

    await press("help:formatting:greetings");
    expect(calls.at(-1)).toMatchObject({
      method: "editMessageText",
      payload: {
        message_id: 100,
        text: expect.stringContaining(
          "<pre>/setwelcome Hello {first}.\n%%%\nGood to see you, {first}.</pre>",
        ),
        reply_markup: {
          inline_keyboard: [
            [{ text: "Back", callback_data: "help:greetings" }],
          ],
        },
      },
    });
    await press("help:greetings");
    expect(calls.at(-1)).toMatchObject({
      payload: {
        message_id: 100,
        text: expect.stringMatching(/^<b>Greetings<\/b>/),
      },
    });
    await send("/help formatting");
    expect(calls.at(-1)).toMatchObject({
      payload: {
        reply_markup: {
          inline_keyboard: [[{ text: "Back", callback_data: "help:main" }]],
        },
      },
    });
  });

  it("lists the note examples and returns from Formatting to Notes", async () => {
    const { send, press, calls } = setup();
    await send("/help notes");
    expect(calls[0]).toMatchObject({
      payload: {
        text: expect.stringContaining(
          "<code>/save rules Be polite and stay on topic.</code>",
        ),
        reply_markup: {
          inline_keyboard: [
            [
              { text: "Back", callback_data: "help:main" },
              { text: "Formatting", callback_data: "help:formatting:notes" },
            ],
          ],
        },
      },
    });
    await press("help:formatting:notes");
    expect(calls.at(-1)).toMatchObject({
      method: "editMessageText",
      payload: {
        message_id: 100,
        text: expect.stringContaining(
          "<code>[Rules](buttonurl://#rules)</code>",
        ),
        reply_markup: {
          inline_keyboard: [[{ text: "Back", callback_data: "help:notes" }]],
        },
      },
    });
  });

  it("shows the Filters examples and returns from Formatting to Filters", async () => {
    const { send, press, calls } = setup();
    await send("/help filters");
    expect(calls[0]).toMatchObject({
      payload: {
        text: expect.stringContaining(
          '<code>/filter "good morning" Good morning, {first}.</code>',
        ),
        reply_markup: {
          inline_keyboard: [
            [
              { text: "Back", callback_data: "help:main" },
              { text: "Formatting", callback_data: "help:formatting:filters" },
            ],
          ],
        },
      },
    });
    await press("help:formatting:filters");
    expect(calls.at(-1)).toMatchObject({
      method: "editMessageText",
      payload: {
        message_id: 100,
        reply_markup: {
          inline_keyboard: [[{ text: "Back", callback_data: "help:filters" }]],
        },
      },
    });
  });

  it.each([
    ["pins", "<code>/pin loud</code>", "Pin messages"],
    ["purges", "marking messages", "48 hours"],
  ])("shows the %s usage and a Back button", async (topic, example, policy) => {
    const { send, press, calls } = setup();
    await send("/help " + topic);
    const page = calls[0].payload as {
      text: string;
      reply_markup: InlineKeyboardMarkup;
    };
    expect(page.text).toContain(example);
    expect(page.text).toContain(policy);
    expect(page.reply_markup.inline_keyboard).toEqual([
      [{ text: "Back", callback_data: "help:main" }],
    ]);
    await press("help:main");
    expect(calls.at(-1)).toMatchObject({
      method: "editMessageText",
      payload: {
        message_id: 100,
        text: expect.stringMatching(/^<b>Bot /),
      },
    });
  });

  it.each([
    "help:",
    "help:unknown",
    "help:formatting:unknown",
    "help:__proto__",
  ])("answers outdated data %s and edits back to Main", async (data) => {
    const { press, calls } = setup();
    await press(data);
    expect(calls).toHaveLength(2);
    expect(calls[0].method).toBe("answerCallbackQuery");
    expect(calls[1]).toMatchObject({
      method: "editMessageText",
      payload: { text: expect.stringMatching(/^<b>Bot /) },
    });
  });

  it("acknowledges a group callback without exposing the guide and leaves other prefixes alone", async () => {
    const { press, calls } = setup();
    await press("help:misc", groups[0]);
    await press("notes:example");
    expect(calls.map(({ method }) => method)).toEqual(["answerCallbackQuery"]);
  });

  it("ignores Telegram's message is not modified error", async () => {
    const { press, calls } = setup("Bad Request: message is not modified");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await press("help:main");
      expect(calls.map(({ method }) => method)).toEqual([
        "answerCallbackQuery",
        "editMessageText",
      ]);
      expect(log).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
    }
  });

  it("can visit every linked page, stays within Telegram limits, and covers the public command menu", async () => {
    const { send, press, calls } = setup();
    await send("/help");
    const visited = new Set<string>(["help:main"]);
    const pageTexts: string[] = [];

    for (const call of calls) {
      if (call.method === "answerCallbackQuery") continue;
      const page = call.payload as {
        text: string;
        reply_markup: InlineKeyboardMarkup;
      };
      expect(page.text.length).toBeLessThanOrEqual(4096);
      pageTexts.push(page.text);

      for (const button of page.reply_markup.inline_keyboard.flat()) {
        expect(button).toHaveProperty("callback_data");
        if (!("callback_data" in button)) continue;
        expect(button.callback_data).toMatch(/^help:/);
        expect(Buffer.byteLength(button.callback_data)).toBeLessThanOrEqual(64);
        if (visited.has(button.callback_data)) continue;
        visited.add(button.callback_data);
        await press(button.callback_data);
      }
    }

    expect(new Set(pageTexts).size).toBe(9);
    expect(visited).toEqual(
      new Set([
        "help:main",
        "help:misc",
        "help:access",
        "help:greetings",
        "help:formatting",
        "help:formatting:greetings",
        "help:notes",
        "help:formatting:notes",
        "help:filters",
        "help:formatting:filters",
        "help:pins",
        "help:purges",
      ]),
    );
    for (const { command } of [
      ...publicCommands,
      ...groupCommands,
      ...groupAdminCommands,
    ]) {
      expect(pageTexts.join("\n")).toMatch(
        new RegExp(`<code>/${command}(?: |</code>)`),
      );
    }
  });
});
