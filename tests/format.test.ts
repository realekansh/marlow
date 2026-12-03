import type { MessageEntity, User } from "grammy/types";
import { describe, expect, it } from "vitest";
import {
  FormattingError,
  parseTemplate,
  renderTemplate,
  sliceTemplateSource,
  type FormatContext,
  type TemplateSource,
} from "../src/format/index.ts";

const user: User = {
  id: 42,
  is_bot: false,
  first_name: "Maya",
  last_name: "Shah",
  username: "mayas",
};
const context: FormatContext = {
  user,
  chatName: "Study group",
  noteLinks: {
    botUsername: "study_group_bot",
    payload: (name) => `test_${name}`,
  },
};

function render(input: string | TemplateSource, who = context, draw = 0) {
  return renderTemplate(
    parseTemplate(typeof input === "string" ? { text: input } : input),
    who,
    draw,
  );
}

describe("Rose markup", () => {
  it.each([
    ["*bold*", "bold", "bold"],
    ["_italic_", "italic", "italic"],
    ["__under__", "underline", "under"],
    ["~gone~", "strikethrough", "gone"],
    ["||quiet||", "spoiler", "quiet"],
    ["`{first} *x*`", "code", "{first} *x*"],
  ])("renders %s as %s", (input, type, text) => {
    expect(render(input)).toMatchObject({
      text,
      entities: [{ type, offset: 0, length: text.length }],
      buttons: [],
    });
  });

  it("nests styles and counts UTF-16 units, including emoji within an entity", () => {
    expect(render("🙂 *a _🙂_ z*")).toMatchObject({
      text: "🙂 a 🙂 z",
      entities: [
        { type: "bold", offset: 3, length: 6 },
        { type: "italic", offset: 5, length: 2 },
      ],
    });
    expect(render("___both___").entities).toEqual([
      { type: "italic", offset: 0, length: 4 },
      { type: "underline", offset: 0, length: 4 },
    ]);
  });

  it("keeps valid formatting after an unmatched opener and honors escaped markers", () => {
    expect(render("*open _yes_ \\~plain\\~ `unfinished")).toMatchObject({
      text: "*open yes ~plain~ `unfinished",
      entities: [{ type: "italic", offset: 6, length: 3 }],
    });
    expect(render("** ____ || `` [missing](example.org")).toMatchObject({
      text: "** ____ || `` [missing](example.org",
      entities: [],
    });
  });

  it("groups quote lines, treats the terminal unmatched marker as expandable, and preserves spoilers", () => {
    expect(render("Head\n>one\n> *two*||\nTail")).toMatchObject({
      text: "Head\none\ntwo\nTail",
      entities: [
        { type: "expandable_blockquote", offset: 5, length: 7 },
        { type: "bold", offset: 9, length: 3 },
      ],
    });
    expect(render("> ||secret||\n> done")).toMatchObject({
      text: "secret\ndone",
      entities: [
        { type: "blockquote", offset: 0, length: 11 },
        { type: "spoiler", offset: 0, length: 6 },
      ],
    });
    expect(render(">a \\||")).toMatchObject({
      text: "a ||",
      entities: [{ type: "blockquote", offset: 0, length: 4 }],
    });
  });

  it("renders nested link labels and destinations with parentheses", () => {
    expect(render("[*Guide*](example.org/a_(b))")).toMatchObject({
      text: "Guide",
      entities: [
        {
          type: "text_link",
          offset: 0,
          length: 5,
          url: "https://example.org/a_(b)",
        },
        { type: "bold", offset: 0, length: 5 },
      ],
    });
  });

  it("keeps code separate from an enclosing style", () => {
    expect(render("*a `b` c*")).toMatchObject({
      text: "a b c",
      entities: [
        { type: "bold", offset: 0, length: 2 },
        { type: "code", offset: 2, length: 1 },
        { type: "bold", offset: 3, length: 2 },
      ],
    });
  });
});

describe("fillings and send options", () => {
  it("renders every filling and preserves unknown names", () => {
    expect(
      render(
        "{first}|{last}|{fullname}|{username}|{mention}|{id}|{chatname}|{unknown}",
      ),
    ).toMatchObject({
      text: "Maya|Shah|Maya Shah|@mayas|Maya|42|Study group|{unknown}",
      entities: [
        { type: "mention", offset: 20, length: 6 },
        { type: "text_mention", offset: 27, length: 4, user },
      ],
    });
    expect(render("{unknown_with_underscores} {FIRST}")).toMatchObject({
      text: "{unknown_with_underscores} {FIRST}",
      entities: [],
    });
  });

  it("inserts names literally, uses a real mention when no username exists, and allows missing last names", () => {
    const person: User = { id: 43, is_bot: false, first_name: "*<&🙂*" };
    const result = render("Hi {username}|{last}|{fullname}", {
      ...context,
      user: person,
    });
    expect(result.text).toBe("Hi *<&🙂*||*<&🙂*");
    expect(result.entities).toEqual([
      { type: "text_mention", offset: 3, length: 6, user: person },
    ]);
    expect(
      render("{first}{chatname}", {
        ...context,
        user: { ...person, first_name: "[Bad](buttonurl://javascript:bad)" },
        chatName: "{nonotif}",
      }),
    ).toMatchObject({
      text: "[Bad](buttonurl://javascript:bad){nonotif}",
      entities: [],
      buttons: [],
      options: { link_preview_options: { is_disabled: true } },
    });
  });

  it("keeps formatting around fillings and removes send options from the text", () => {
    expect(
      render("*Hello {first}*{preview}{nonotif}{protect}{mediaspoiler}"),
    ).toEqual({
      text: "Hello Maya",
      entities: [{ type: "bold", offset: 0, length: 10 }],
      buttons: [],
      options: {
        link_preview_options: { is_disabled: false },
        disable_notification: true,
        protect_content: true,
        has_spoiler: true,
      },
    });
  });
});

describe("buttons and variants", () => {
  it("groups buttons, including a first button with :same, and creates a source-chat note link", () => {
    expect(
      render(
        "Read[Site](buttonurl://example.org:same)[For {first}](buttonurl://https://example.org/docs:same)[Rules](buttonurl://#RULES)",
      ),
    ).toMatchObject({
      text: "Read",
      entities: [],
      buttons: [
        [
          { text: "Site", url: "https://example.org" },
          { text: "For Maya", url: "https://example.org/docs" },
        ],
        [
          {
            text: "Rules",
            url: "https://t.me/study_group_bot?start=test_rules",
          },
        ],
      ],
    });
    const result = render("Read[Note](buttonurl://#" + "x".repeat(32) + ")", {
      ...context,
      noteLinks: {
        botUsername: "study_group_bot",
        payload: (name) => `test_${name}`,
      },
    });
    const payload = new URL(result.buttons[0][0].url).searchParams.get("start");
    expect(payload).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
  });

  it.each([
    "javascript:alert(1)",
    "data:text/html,x",
    "ftp://example.org",
    "file:///tmp/x",
    "//example.org",
    "https://[bad]",
    "https://example.org/a b",
    "#invalid.name",
  ])("rejects unsupported button target %s when parsing", (url) =>
    expect(() =>
      parseTemplate({ text: `Hi[Open](buttonurl://${url})` }),
    ).toThrow(FormattingError),
  );

  it("accepts a Telegram URL and requires context for a note link", () => {
    expect(render("Hi[User](buttonurl://tg://user?id=42)").buttons).toEqual([
      [{ text: "User", url: "tg://user?id=42" }],
    ]);
    expect(() =>
      render("Hi[Note](buttonurl://#note)", { user, chatName: "Test" }),
    ).toThrow("Note buttons are unavailable here.");
  });

  it("handles bracketed IPv6 hosts and rejects invalid addresses", () => {
    expect(
      render("Hi[Site](buttonurl://https://[::1]:8080/) ").buttons,
    ).toEqual([[{ text: "Site", url: "https://[::1]:8080/" }]]);
  });

  it("only splits standalone separators, selecting the complete variant with its own button rows and options", () => {
    const input = {
      text: "Keep %%% here\r\n  %%% \r\nSecond[Docs](buttonurl://example.org){protect}\r\n%%%\r\n",
    };
    expect(render(input)).toMatchObject({ text: "Keep %%% here", buttons: [] });
    expect(render(input, context, 0.75)).toMatchObject({
      text: "Second",
      buttons: [[{ text: "Docs", url: "https://example.org" }]],
      options: { protect_content: true },
    });
    expect(() => render(input, context, 1)).toThrow(FormattingError);
    expect(() =>
      render({
        text: "First\n%%%\nSecond[Bad](buttonurl://ftp://example.org)",
      }),
    ).toThrow(FormattingError);
    expect(render("  ").text).toBe("  ");
  });
});

describe("Telegram source entities and length limits", () => {
  it("shifts native entities after command arguments, then offsets them through markup and fillings", () => {
    const text = "/save faq 🙂 {first} *new* link";
    const native: MessageEntity[] = [
      { type: "bot_command", offset: 0, length: 5 },
      { type: "underline", offset: text.indexOf("{first}"), length: 7 },
      {
        type: "text_link",
        offset: text.indexOf("link"),
        length: 4,
        url: "https://example.org",
      },
    ];
    const source = sliceTemplateSource(
      { text, entities: native },
      "/save faq ".length,
    );
    expect(source.entities).toEqual([
      { type: "underline", offset: 3, length: 7 },
      { type: "text_link", offset: 17, length: 4, url: "https://example.org" },
    ]);
    expect(render(source)).toMatchObject({
      text: "🙂 Maya new link",
      entities: [
        { type: "underline", offset: 3, length: 4 },
        { type: "bold", offset: 8, length: 3 },
        {
          type: "text_link",
          offset: 12,
          length: 4,
          url: "https://example.org",
        },
      ],
    });
    expect(native[0]).toEqual({ type: "bot_command", offset: 0, length: 5 });
  });

  it("clips visual entities at a prefix and preserves native code verbatim", () => {
    const source = sliceTemplateSource(
      {
        text: "/welcome {first} *x*",
        entities: [
          { type: "italic", offset: 0, length: 9 },
          { type: "pre", offset: 9, length: 11, language: "text" },
        ],
      },
      8,
    );
    expect(render(source)).toMatchObject({
      text: " {first} *x*",
      entities: [
        { type: "italic", offset: 0, length: 1 },
        { type: "pre", offset: 1, length: 11, language: "text" },
      ],
    });
    expect(() => sliceTemplateSource({ text: "🙂x" }, 1)).toThrow(
      FormattingError,
    );
  });

  it("uses the selected variant's native entities with local offsets", () => {
    const text = "First\n%%%\n🙂 second";
    expect(
      render(
        {
          text,
          entities: [
            { type: "bold", offset: text.indexOf("second"), length: 6 },
          ],
        },
        context,
        0.7,
      ),
    ).toMatchObject({
      text: "🙂 second",
      entities: [{ type: "bold", offset: 3, length: 6 }],
    });
  });

  it("applies the message and caption limits after filling and keeps media metadata", () => {
    const withName = (first_name: string): FormatContext => ({
      ...context,
      user: { ...user, first_name },
    });
    expect(render("{first}", withName("x".repeat(4096))).text).toHaveLength(
      4096,
    );
    expect(render("*" + "🙂".repeat(4096) + "*").entities[0].length).toBe(8192);
    expect(() => render("{first}x", withName("x".repeat(4096)))).toThrow(
      "Rendered text exceeds 4096 characters.",
    );
    const media = { type: "photo", fileId: "telegram-file-id" } as const;
    expect(
      render({ text: "{first}", media }, withName("x".repeat(1024))).media,
    ).toEqual(media);
    expect(() =>
      render({ text: "{first}x", media }, withName("x".repeat(1024))),
    ).toThrow("Rendered caption exceeds 1024 characters.");
  });
});
