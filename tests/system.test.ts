import type { Update, User } from "grammy/types";
import { describe, expect, it, vi } from "vitest";
import { createBot } from "../src/bot.ts";
import { MemoryRepository } from "../src/storage/memory.ts";
import { botInfo } from "./bot-info.ts";

const owner: User = { id: 42, is_bot: false, first_name: "Owner" };

function setup() {
  const repository = new MemoryRepository();
  const replies: string[] = [];
  const restart = vi.fn<(updateId: number) => void>();
  let apiCalls = 0;
  const bot = createBot(
    "123:synthetic_token",
    {
      ownerId: owner.id,
      repository,
      version: "0.1.0",
      restart,
    },
    { botInfo },
  );

  bot.api.config.use(async (_prev, method, payload) => {
    if (method === "getMe") {
      apiCalls++;
      // A transformer is generic in the method, which TypeScript cannot narrow in this branch.
      return { ok: true, result: botInfo as never };
    }
    if (
      method === "sendMessage" &&
      "text" in payload &&
      typeof payload.text === "string"
    ) {
      replies.push(payload.text);
      return { ok: true, result: { message_id: 99 } as never };
    }
    throw new Error(`Unexpected API method ${method}`);
  });

  let id = 0;
  function send(
    text: string,
    fields: Partial<NonNullable<Update["message"]>> = {},
  ) {
    id++;
    const update: Update = {
      update_id: id,
      message: {
        message_id: id,
        date: 0,
        chat: { id: -10, type: "group", title: "Test group" },
        from: owner,
        text,
        entities: [
          { type: "bot_command", offset: 0, length: text.split(" ")[0].length },
        ],
        ...fields,
      },
    };
    return bot.handleUpdate(update);
  }

  return {
    bot,
    repository,
    replies,
    restart,
    send,
    getApiCalls: () => apiCalls,
  };
}

describe("system commands", () => {
  it("pings the API once and shows uptime", async () => {
    const { send, replies, getApiCalls } = setup();
    await send("/ping@test_group_bot");
    await send("/alive");
    expect(getApiCalls()).toBe(1);
    expect(replies[0]).toMatch(/^Pong\. \d+ ms$/);
    expect(replies[1]).toMatch(
      /^<b>Running<\/b>\nUptime: \d+d \d+h \d+m \d+s$/,
    );
  });

  it("counts distinct groups and excludes private chats", async () => {
    const { send, replies } = setup();
    await send("/alive");
    await send("/ping");
    await send("/alive", {
      chat: { id: 42, type: "private", first_name: "Owner" },
    });
    await send("/stats", {
      chat: { id: -20, type: "supergroup", title: "Second group" },
    });
    expect(replies[3]).toContain("Chats: 2\nNotes: 0\nFilters: 0");
    expect(replies[3]).toContain("Bot: 0.1.0");
    expect(replies[3]).toMatch(/^<b>Stats<\/b>\n/);
  });

  it("denies a non-owner and a sender acting as a group or channel", async () => {
    const { send, replies, restart } = setup();
    await send("/stats", {
      from: { id: 43, is_bot: false, first_name: "Member" },
    });
    await send("/restart", {
      sender_chat: { id: -10, type: "group", title: "Test group" },
    });
    await send("/restart", {
      sender_chat: { id: -30, type: "channel", title: "Test channel" },
    });
    expect(replies).toEqual(
      Array(3).fill("Only the bot owner can use this command."),
    );
    expect(restart).not.toHaveBeenCalled();
  });

  it("rejects unexpected arguments and ignores commands for other bots", async () => {
    const { send, replies, restart, getApiCalls } = setup();
    await send("/restart now");
    await send("/ping extra");
    await send("/restart@other_bot");
    expect(replies).toEqual([
      "Use /restart without arguments.",
      "Use /ping without arguments.",
    ]);
    expect(restart).not.toHaveBeenCalled();
    expect(getApiCalls()).toBe(0);
  });

  it("requests restart only after the reply succeeds", async () => {
    const { send, replies, restart } = setup();
    restart.mockImplementation(() => expect(replies).toEqual(["Restarting."]));
    await send("/restart");
    expect(restart).toHaveBeenCalledExactlyOnceWith(1);
  });

  it("keeps API error details out of chat and logs and skips a failed restart", async () => {
    const { bot, send, restart } = setup();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const attempted: string[] = [];
    bot.api.config.use(async (prev, method, payload, signal) => {
      if (
        method === "sendMessage" &&
        "text" in payload &&
        typeof payload.text === "string"
      ) {
        attempted.push(payload.text);
        if (payload.text === "Restarting.") {
          return {
            ok: false,
            error_code: 403,
            description: "sensitive Telegram error details",
          };
        }
      }
      return prev(method, payload, signal);
    });
    try {
      await send("/restart");
      expect(restart).not.toHaveBeenCalled();
      expect(attempted).toEqual([
        "Restarting.",
        "I could not complete that command.",
      ]);
      expect(log.mock.calls.flat().join(" ")).not.toContain(
        "sensitive Telegram error details",
      );
    } finally {
      log.mockRestore();
    }
  });
});

describe("/id", () => {
  const group = {
    type: "supergroup",
    id: -1001234567890,
    title: "Test & <group>",
  } as const;
  const channel = {
    type: "channel",
    id: -1002222222222,
    title: "<channel>",
  } as const;
  const replied = {
    chat: group,
    date: 1,
    message_id: 55,
    from: { ...owner, id: 43 },
    reply_to_message: undefined,
  };

  it("shows just the user's ID in private and adds the chat ID in groups", async () => {
    const { send, replies } = setup();
    await send("/id", {
      chat: { type: "private", id: owner.id, first_name: owner.first_name },
    });
    await send("/id", { chat: group, from: { ...owner, id: 43 } });
    expect(replies).toEqual([
      "<b>IDs</b>\nYour ID: <code>42</code>",
      "<b>IDs</b>\nYour ID: <code>43</code>\nChat ID: <code>-1001234567890</code>",
    ]);
  });

  it("shows the replied user or sender chat ID, and never shows Telegram's synthetic user ID", async () => {
    const { send, replies } = setup();
    await send("/id", { chat: group, reply_to_message: replied });
    await send("/id", {
      chat: group,
      reply_to_message: { ...replied, sender_chat: group },
    });
    await send("/id", {
      chat: group,
      reply_to_message: { ...replied, sender_chat: channel },
    });
    await send("/id", { chat: group, sender_chat: channel, from: undefined });
    expect(replies[0]).toContain("Replied user ID: <code>43</code>");
    expect(replies[1]).toContain(
      "Replied sender chat ID: <code>-1001234567890</code>",
    );
    expect(replies[2]).toContain(
      "Replied sender chat ID: <code>-1002222222222</code>",
    );
    expect(replies[1]).not.toContain("<code>43</code>");
    expect(replies[2]).not.toContain("<code>43</code>");
    expect(replies[3]).toBe(
      "<b>IDs</b>\nSender chat ID: <code>-1002222222222</code>\nChat ID: <code>-1001234567890</code>",
    );
  });

  it("handles an unavailable reply sender and rejects arguments", async () => {
    const { send, replies } = setup();
    await send("/id", {
      chat: group,
      reply_to_message: { ...replied, from: undefined },
    });
    expect(replies[0]).toContain("Replied sender ID: unavailable");
    await send("/id extra");
    expect(replies[1]).toBe("Use /id without arguments.");
  });
});
