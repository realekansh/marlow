import { InlineKeyboard } from "grammy";
import { noSpecialPermissions } from "../../core/permissions.ts";
import { escapeHtml } from "../../core/command-output.ts";

type PageId =
  | "main"
  | "misc"
  | "access"
  | "greetings"
  | "notes"
  | "filters"
  | "formatting"
  | "pins"
  | "purges";
const formattingOrigins = {
  "formatting:greetings": "greetings",
  "formatting:notes": "notes",
  "formatting:filters": "filters",
} as const;
type FormattingOrigin = keyof typeof formattingOrigins;
type PageContext = {
  intro: string;
  owner: boolean;
  specialPermissions: readonly string[];
};
type Page = {
  lines: (context: PageContext) => string[];
  buttons: {
    label: string;
    target: PageId | FormattingOrigin | "back";
  }[][];
};

export const helpPrefix = "help:";

function code(value: string): string {
  return `<code>${escapeHtml(value)}</code>`;
}

function commandLine(command: string, description: string): string {
  return `${code(command)} - ${escapeHtml(description)}`;
}

const basicCommands = [
  commandLine("/start", "check that I am available"),
  commandLine("/help", "open this guide"),
  commandLine("/ping", "check my response time"),
];

export function renderIntro(
  botName: string,
  ownerId: number,
  ownerName: string,
): string {
  return [
    `<b>${escapeHtml(botName)}</b>`,
    "",
    `I am the personal assistant to <a href="tg://user?id=${ownerId}">${escapeHtml(ownerName)}</a>.`,
    "I greet new members, keep notes, reply to keywords, pin messages, and clean up chats.",
  ].join("\n");
}

const pages: Record<PageId, Page> = {
  main: {
    lines: ({ intro }) => [
      intro,
      "",
      "Basic commands:",
      ...basicCommands,
      "",
      "Choose a topic below to learn how it works.",
    ],
    buttons: [
      [
        { label: "Greetings", target: "greetings" },
        { label: "Notes", target: "notes" },
      ],
      [
        { label: "Filters", target: "filters" },
        { label: "Formatting", target: "formatting" },
      ],
      [
        { label: "Pins", target: "pins" },
        { label: "Purges", target: "purges" },
      ],
      [
        { label: "Access", target: "access" },
        { label: "Misc", target: "misc" },
      ],
    ],
  },
  greetings: {
    lines: () => [
      "<b>Greetings</b>",
      "",
      'I can send a welcome message when someone joins the group. Setting it up needs the "Change group info" admin right.',
      "",
      "Commands:",
      commandLine("/setwelcome <message>", "set the welcome message"),
      commandLine("/welcome", "show the current settings and a preview"),
      `${code("/welcome on")} or ${code("/welcome off")} - turn welcomes on or off`,
      commandLine("/resetwelcome", "restore the default"),
      "",
      "Examples:",
      code("/setwelcome Hello {first}, welcome to {chatname}."),
      "",
      "With a button:",
      code(
        "/setwelcome Hello {mention}. Please read the guide. [Open guide](buttonurl://example.com)",
      ),
      `After saving a ${code("rules")} note, you can link to it in a welcome.`,
      code("/setwelcome Hello {first}. [Rules](buttonurl://#rules)"),
      "",
      `To use a photo or other media, reply to it with ${code("/setwelcome")}.`,
      `Welcomes start off. Use ${code("/welcome on")} to enable them.`,
      "",
      "I must be an admin to see people join.",
    ],
    buttons: [
      [
        { label: "Back", target: "main" },
        { label: "Formatting", target: "formatting:greetings" },
      ],
    ],
  },
  notes: {
    lines: () => [
      "<b>Notes</b>",
      "",
      'Notes save information that anyone in the group can ask for later. Saving and removing notes needs the "Change group info" admin right.',
      "",
      "Commands:",
      commandLine("/save <name> <text>", "save a note"),
      `${code("/get <name>")} or ${code("#name")} - show a note`,
      commandLine("/notes", "list saved notes"),
      commandLine("/clear <name>", "remove a note"),
      "",
      "Examples:",
      code("/save rules Be polite and stay on topic."),
      `Then anyone in the group can send ${code("#rules")}.`,
      "",
      `To save an existing message or media, reply to it with ${code("/save name")}.`,
      `Names may use letters, numbers, ${code("_")} and ${code("-")}, up to 32 characters. Capitalization does not matter.`,
      "",
      `Link to the group's saved rules from another note with ${code("/save guide Read this first. [Rules](buttonurl://#rules)")}.`,
      "The button opens the note in private chat for current members of the source group.",
    ],
    buttons: [
      [
        { label: "Back", target: "main" },
        { label: "Formatting", target: "formatting:notes" },
      ],
    ],
  },
  filters: {
    lines: () => [
      "<b>Filters</b>",
      "",
      'A filter makes me reply automatically when a message contains a chosen word or phrase. Adding and removing filters needs the "Change group info" admin right.',
      "",
      "Commands:",
      commandLine("/filter <trigger> <reply>", "add or replace a filter"),
      commandLine("/filters", "list filters"),
      commandLine("/stop <trigger>", "remove a filter"),
      "",
      "Examples:",
      code("/filter hello Hello {first}."),
      code('/filter "good morning" Good morning, {first}.'),
      code('/stop "good morning"'),
      "",
      `To reply with media, reply to it with ${code("/filter <trigger>")}.`,
      "Use double quotes around multiword triggers. Triggers can be up to 256 characters.",
      "",
      `Matching ignores capitalization and works on whole words. ${code("hello")} does not match ${code("othello")}. If several filters match, the longest trigger wins.`,
      "Each group has a two-second pause between filter replies.",
    ],
    buttons: [
      [
        { label: "Back", target: "main" },
        { label: "Formatting", target: "formatting:filters" },
      ],
    ],
  },
  formatting: {
    lines: () => [
      "<b>Formatting</b>",
      "",
      "You can use these in welcome messages, notes, and filter replies.",
      "",
      "Text:",
      ...[
        "*bold*",
        "_italic_",
        "__underline__",
        "~strikethrough~",
        "||spoiler||",
        "`code`",
        "[link text](https://example.com)",
        ">quoted line",
      ].map(code),
      "",
      "Buttons:",
      commandLine("[Website](buttonurl://example.com)", "new row"),
      commandLine(
        "[Docs](buttonurl://example.com:same)",
        "same row as the previous button",
      ),
      commandLine(
        "[Rules](buttonurl://#rules)",
        "open the group’s “rules” note in private chat",
      ),
      "",
      "Fillings:",
      `${code("{first}")} ${code("{last}")} ${code("{fullname}")} - the person's name`,
      `${code("{username}")} ${code("{mention}")} ${code("{id}")} - the person's username, mention, or ID`,
      commandLine("{chatname}", "group name"),
      commandLine("{preview}", "show link previews in text messages"),
      commandLine("{nonotif}", "send silently"),
      commandLine("{protect}", "block forwarding and saving"),
      commandLine(
        "{mediaspoiler}",
        "hide a photo, video, or animation behind a spoiler",
      ),
      "",
      `Random welcomes use ${code("%%%")} on its own line between versions.`,
      `<pre>${escapeHtml("/setwelcome Hello {first}.\n%%%\nGood to see you, {first}.")}</pre>`,
    ],
    buttons: [[{ label: "Back", target: "back" }]],
  },
  pins: {
    lines: () => [
      "<b>Pins</b>",
      "",
      'You need the "Pin messages" admin right. I need the "Pin messages" admin right.',
      "",
      commandLine(
        "/pin",
        "reply to a message to pin it without notifying members",
      ),
      commandLine("/pin loud", "pin and notify members"),
      commandLine("/unpin", "unpin the replied message, or the latest pin"),
      commandLine("/unpinall", "remove all pins after you confirm"),
      "",
      `Send ${code("/unpinall")} as yourself. Only you can confirm it, within one minute.`,
    ],
    buttons: [[{ label: "Back", target: "main" }]],
  },
  purges: {
    lines: () => [
      "<b>Purges</b>",
      "",
      'You need the "Delete messages" admin right. I need the "Delete messages" admin right.',
      "",
      commandLine("/del", "reply to a message to delete it and the command"),
      commandLine(
        "/purge",
        "reply to the first message to delete through the command",
      ),
      "",
      commandLine("/spurge", "purge without a success notice"),
      commandLine("/purgefrom", "reply to the first message to mark the start"),
      commandLine(
        "/purgeto",
        "reply to the last message to purge the marked range",
      ),
      "",
      "Marked starts expire after ten minutes. Send both commands as yourself.",
      "For a marked range, I also remove the two commands and the start notice.",
      "The success notice from /purge or /purgeto disappears after five seconds.",
      "",
      `For example, reply to the first spam message with ${code("/purge")}.`,
      "",
      "Deleted messages cannot be restored. Telegram only lets me delete messages under 48 hours old. A purge covers up to 1000 message IDs in the group, including associated command and marking messages. Telegram may skip unavailable messages.",
    ],
    buttons: [[{ label: "Back", target: "main" }]],
  },
  access: {
    lines: ({ specialPermissions }) => [
      "<b>Access</b>",
      "",
      "The bot owner can grant special permissions to a member of this group. Telegram admin rights control group management.",
      "",
      commandLine(
        "/approve <user ID> <permission>",
        "grant a special permission",
      ),
      commandLine(
        "/unapprove <user ID> <permission|all>",
        "revoke one or all special permissions",
      ),
      commandLine("/approved", "list grants in this group"),
      "Reply to a user's message to omit the ID.",
      specialPermissions.length
        ? `Available special permissions: ${specialPermissions.map(code).join(", ")}.`
        : noSpecialPermissions,
      "Grants apply only in this group.",
      "Only the bot owner can manage grants, view stats, or restart the bot.",
    ],
    buttons: [[{ label: "Back", target: "main" }]],
  },
  misc: {
    lines: ({ owner }) => [
      "<b>Misc</b>",
      "",
      ...basicCommands,
      commandLine("/alive", "show how long I have been running"),
      commandLine("/id", "show user and chat IDs"),
      ...(owner
        ? [
            "",
            "Bot owner only:",
            commandLine("/stats", "show bot statistics"),
            commandLine("/restart", "restart the bot"),
          ]
        : []),
    ],
    buttons: [[{ label: "Back", target: "main" }]],
  },
};

function isPageId(value: string): value is PageId {
  return Object.hasOwn(pages, value);
}

export function renderHelpPage(topic: string, context: PageContext) {
  const topicId = topic === "general" ? "misc" : topic;
  const origin = Object.hasOwn(formattingOrigins, topic)
    ? formattingOrigins[topic as FormattingOrigin]
    : undefined;
  const page =
    pages[origin ? "formatting" : isPageId(topicId) ? topicId : "main"];
  const back = origin ?? "main";

  return {
    text: page.lines(context).join("\n"),
    options: {
      parse_mode: "HTML" as const,
      link_preview_options: { is_disabled: true },
      reply_markup: {
        inline_keyboard: page.buttons.map((row) =>
          row.map(({ label, target }) =>
            InlineKeyboard.text(
              label,
              helpPrefix + (target === "back" ? back : target),
            ),
          ),
        ),
      },
    },
  };
}
