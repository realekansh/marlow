<h1 align="center">Marlow</h1>
<p align="center">A self-hosted bot for your Telegram groups with customizable welcomes, shared notes, keyword replies, and moderation commands.</p>

<p align="center">
  <a href="https://www.typescriptlang.org/">
    <img src="https://img.shields.io/badge/TypeScript-Strict-1E1B2E?style=for-the-badge&amp;logo=typescript&amp;logoColor=8B7CF6" alt="TypeScript Strict">
  </a>
  <a href="https://grammy.dev/">
    <img src="https://img.shields.io/badge/grammY-Telegram-1E1B2E?style=for-the-badge&amp;logo=telegram&amp;logoColor=6C9EFF" alt="grammY Telegram">
  </a>
  <a href="https://nodejs.org/">
    <img src="https://img.shields.io/badge/Node.js-24.x-1E1B2E?style=for-the-badge&amp;logo=node.js&amp;logoColor=7ED957" alt="Node.js 24.x">
  </a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/176-Tests-1E1B2E?style=for-the-badge&amp;logo=vitest&amp;logoColor=F59E9B" alt="176 Tests">
  <img src="https://img.shields.io/badge/Version-v0.1.0-1E1B2E?style=for-the-badge&amp;logo=git&amp;logoColor=A78BFA" alt="Version v0.1.0">
  <img src="https://img.shields.io/badge/MIT-License-1E1B2E?style=for-the-badge&amp;logo=opensourceinitiative&amp;logoColor=F5D76E" alt="MIT License">
</p>

---

## Features

- **Welcomes:** Greet new members with a personalized message, media, or buttons.
- **Notes:** Save rules and FAQs that members can open with a shortcut such as `#rules`.
- **Filters:** Reply to keywords and phrases in messages and captions. The longest match wins.
- **Moderation:** Pin messages, confirm before clearing all pins, and delete individual messages or ranges.
- **Inline help:** Browse commands, permissions, and Rose-style formatting examples in Telegram.

## Requirements

- Node.js 24 LTS and npm
- A PostgreSQL database
- A Telegram bot token from BotFather and the owner’s numeric Telegram user ID
- A Telegram group where you can make the bot an admin

## Getting started

1. Create a separate test bot with BotFather and open its private chat with `/start`.
2. From the project root, create `.env` if needed and install the locked dependencies.

   ```sh
   test -e .env || cp .env.example .env
   npm ci
   ```

3. Set `BOT_TOKEN`, `OWNER_ID`, and `DATABASE_URL` in `.env`. Keep `MODE=polling` for local development.
4. Apply the database migrations and start the bot.

   ```sh
   npm run migrate
   npm run dev
   ```

5. Send `/ping` in the bot’s private chat to check that it responds. Add the bot to a test group and make it an admin so it can receive member joins and ordinary group messages.

Run `npm run migrate` again when new migrations are added. The migration runner only needs `DATABASE_URL`. The bot uses PostgreSQL to keep welcomes, notes, and filters separate for each group.

## Usage

Open `/help` in private chat for the inline guide, or send it in a group for a link to the guide. Use `/help notes`, `/help filters`, or `/help purges` to jump to a topic. Open `/help formatting` for text styles, buttons, and placeholders.

To set up a welcome with a link to your group rules, send these commands separately in the group from an admin account with **Change group info**.

```text
/save rules Be polite and stay on topic.
/setwelcome Hello {mention}, welcome to {chatname}. [Rules](buttonurl://#rules)
/welcome
/welcome on
```

`/welcome` previews the message. Welcomes start disabled in each group. Members can open the rules by sending `#rules` in the group or tapping the button, which opens the note in private chat after a membership check.

### Command reference

| Task | Commands | Access |
| --- | --- | --- |
| Help and status | `/start`, `/help [topic]`, `/ping`, `/alive`, `/id` | Anyone |
| Welcome messages | `/setwelcome <text>`, `/welcome [on\|off]`, `/resetwelcome` | **Change group info** |
| Manage notes | `/save <name> <text>`, `/clear <name>` | **Change group info** |
| Read notes | `/get <name>`, `#name`, `/notes` | Group members |
| Manage filters | `/filter <trigger> <reply>`, `/stop <trigger>` | **Change group info** |
| List filters | `/filters` | Group members |
| Manage pins | `/pin`, `/pin loud`, `/unpin`, `/unpinall` | **Pin messages** |
| Delete messages | `/del`, `/purge`, `/spurge`, `/purgefrom`, `/purgeto` | **Delete messages** |
| Process controls | `/stats`, `/restart` | Bot owner |
| Special permissions | `/approve`, `/unapprove`, `/approved` | Bot owner in a group. The permission registry is currently empty. |

`/resetwelcome` restores the default text and keeps the on/off setting. Note names are case-insensitive and can contain up to 32 letters, digits, underscores, or hyphens.

Reply to a message with `/setwelcome`, `/save <name>`, or `/filter <trigger>` to reuse its text or supported media. Use double quotes around multiword triggers when adding or removing them, as in `/filter "good morning" Good morning, {first}.` Triggers can contain up to 256 characters and match whole words regardless of case. Each group has a two-second cooldown after a filter reply attempt.

Telegram group rights apply to every caller, including the bot owner. For pinning and deletion, grant the matching rights to the bot as well. Reply to a message to pin or delete it. `/pin loud` notifies members, and `/unpin` without a reply removes the latest pin. Send `/unpinall` from your personal account and confirm within one minute.

Reply to the first message with `/purge` to delete through the command. `/spurge` skips the success notice. To select both endpoints, reply to the first message with `/purgefrom` and to the last with `/purgeto` from the same personal account within ten minutes. A restart clears the mark. Deletion is permanent. Targets must be under 48 hours old, and each purge covers up to 1,000 message IDs, including command and marking messages.

Send owner commands from the personal account configured as `OWNER_ID`. `/id` shows your user ID and, in a group, the chat ID.

## Configuration

Set these values in `.env` for local development or in the service environment when hosting.

| Variable | Purpose |
| --- | --- |
| `BOT_TOKEN` | Token issued by BotFather |
| `OWNER_ID` | Positive numeric ID for the owner’s personal Telegram account |
| `DATABASE_URL` | PostgreSQL connection URL |
| `MODE` | `polling` by default, or `webhook` |
| `PORT` | Webhook HTTP port, default `3000` |
| `WEBHOOK_URL` | Public HTTPS origin, required in webhook mode |
| `WEBHOOK_SECRET` | Random secret of 1–256 letters, digits, underscores, or hyphens, required in webhook mode |

### Webhook mode

Set `MODE=webhook` and configure your host or reverse proxy to terminate HTTPS and forward requests to the configured HTTP port. The bot listens on `0.0.0.0`, registers `/telegram/webhook` under the configured origin, and verifies Telegram’s secret header.

```sh
npm run migrate
npm run build
npm start
```

Run one instance per bot token. To use `/restart`, configure a process supervisor to relaunch the bot after it acknowledges the Telegram update and exits with status 1.

## Repository structure

| Path | Contents |
| --- | --- |
| `src/index.ts`, `src/bot.ts` | Process startup and shutdown, and bot wiring |
| `src/features/` | Telegram help, group management, and owner commands |
| `src/core/`, `src/format/` | Configuration, permissions, webhook handling, and template formatting |
| `src/storage/` | PostgreSQL and in-memory repositories, and SQL migrations |
| `tests/` | Vitest suites, including opt-in PostgreSQL tests |

## Development

The bot uses TypeScript and grammY. Tests use Vitest with an in-memory repository by default.

```sh
npm run typecheck
npm run lint
npm test
npm run build
```

The test badge counts the full suite, including the three PostgreSQL integration tests skipped by default. To run them with a dedicated PostgreSQL database on localhost configured in `.env`, apply the migrations first. The integration tests roll back their data changes.

```sh
env -u DATABASE_URL npm run migrate
env -u DATABASE_URL RUN_POSTGRES_TESTS=1 node --env-file=.env node_modules/vitest/vitest.mjs run tests/postgres-*.test.ts
```

### Telegram smoke test

In a test group, preview and enable a welcome, then have another account join. Save a note and open it from both the group and a welcome button. Send a matching filter message from another account, then try pinning and purging a few disposable messages. Repeat a protected command from an account without the required group right to check the denial. With a supervisor, verify `/restart` in each mode by checking that the bot replies once, comes back up, and answers `/alive`.

## License

Marlow is available under the [MIT License](LICENSE).
