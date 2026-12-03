# AGENTS.md

## Project
Marlow is a Telegram group management bot for one owner’s groups. Read [README.md](README.md) and the corresponding help page before changing a command.

## Stack
- Node.js 24 LTS, TypeScript with `strict: true`, ESM
- grammY 1.x, `@grammyjs/auto-retry`
- Postgres through `pg`, plain SQL migrations
- Vitest, ESLint, Prettier, npm
- Long polling in development, webhook in production

Ask before adding any other runtime dependency.

## Commands
Keep these npm scripts working.
- `npm run dev`
- `npm run build`
- `npm start`
- `npm run typecheck`
- `npm run lint`
- `npm test`
- `npm run migrate`

## Layout
- `src/features/<name>/` one folder per feature, exporting a grammY `Composer`
- `src/core/` config, logger, permissions, errors
- `src/format/` Rose-style parser and renderer (pure functions, no Telegram calls)
- `src/storage/` repository interfaces, Postgres and in-memory implementations
- `src/bot.ts` wiring only; `src/index.ts` startup and shutdown

Features do not import each other. SQL lives only in `src/storage/`.

## Rules
- Do not guess Bot API methods or grammY signatures. Check the installed types and the official docs.
- Update the relevant help page whenever a command is added or changed.
- No `any`, no `@ts-ignore`. Validate environment variables once at startup.
- No placeholders, TODO stubs, or commented-out code in finished work.
- No abstraction until two real callers need it. No features outside the current task.
- Never log or commit tokens, database URLs, or message contents. Keep `.env.example` current.
- Every database query for chat data is scoped by `chat_id`. Use parameterized queries.
- Check both the caller's admin right and the bot's admin right before a moderation action.
- Group management uses Telegram admin rights for every caller. Special grants are scoped to one user and one group.
- Every new special command must register its permission in `src/core/permissions.ts` and use the central `canUse` check.
- `/restart`, `/stats`, `/approve`, `/unapprove`, and `/approved` are for `OWNER_ID` only and are never grantable.
- Do not run the bot against the production token, deploy, or push without being asked.

## Bot messages
- Plain, short English. No emojis, no jokes, no exclamation marks.
- State what happened, or what is missing and how to fix it.
  Good: `I need the "Delete messages" admin right to do that.`
- Never show stack traces or internal errors in a chat.
- Text written by admins (welcome, notes, filters) is rendered as they wrote it, emojis included.

## Definition of done
1. `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` all pass.
2. New behavior has tests, including the permission-denied and bad-input cases.
3. Keep `/help` and `README.md` in sync with implemented behavior.
4. Report what changed, what you ran, and what still needs a manual check in Telegram.
   Do not claim something works if you did not run it.

## Code Review Rules
Flag: missing permission checks, queries without `chat_id`, unescaped user input,
unhandled Telegram API errors, secrets in code or logs, and tests that only mock the unit under test.
