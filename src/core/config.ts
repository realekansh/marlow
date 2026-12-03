export const webhookPath = "/telegram/webhook";

type CommonConfig = {
  botToken: string;
  ownerId: number;
  databaseUrl: string;
};

export type Config = CommonConfig &
  ({ mode: "polling" } | { mode: "webhook"; webhookUrl: string; webhookSecret: string; port: number });

export class ConfigError extends Error {}

function invalid(name: string, requirement: string): never {
  throw new ConfigError(`${name} ${requirement}.`);
}

function readUrl(value: string, name: string): URL {
  try {
    return new URL(value);
  } catch {
    return invalid(name, "must be a valid URL");
  }
}

export function readDatabaseUrl(env: NodeJS.ProcessEnv): string {
  const url = readUrl(env.DATABASE_URL ?? "", "DATABASE_URL");
  if (!["postgres:", "postgresql:"].includes(url.protocol)) {
    invalid("DATABASE_URL", "must use postgres or postgresql");
  }
  return url.href;
}

export function readConfig(env: NodeJS.ProcessEnv): Config {
  const botToken = env.BOT_TOKEN ?? "";
  if (!/^\d+:[A-Za-z0-9_-]+$/.test(botToken)) {
    invalid("BOT_TOKEN", "must be a Telegram bot token");
  }

  const owner = env.OWNER_ID ?? "";
  const ownerId = Number(owner);
  if (!/^[1-9]\d*$/.test(owner) || !Number.isSafeInteger(ownerId)) {
    invalid("OWNER_ID", "must be a positive Telegram user ID");
  }

  const mode = env.MODE ?? "polling";
  if (mode !== "polling" && mode !== "webhook") {
    invalid("MODE", "must be polling or webhook");
  }

  const portText = env.PORT ?? "3000";
  const port = Number(portText);
  if (!/^\d+$/.test(portText) || port < 1 || port > 65535) {
    invalid("PORT", "must be an integer between 1 and 65535");
  }

  const databaseUrl = readDatabaseUrl(env);
  const common = { botToken, ownerId, databaseUrl };
  if (mode === "polling") return { ...common, mode };

  const url = readUrl(env.WEBHOOK_URL ?? "", "WEBHOOK_URL");
  if (url.protocol !== "https:" || url.pathname !== "/" || url.search || url.hash || url.username || url.password) {
    invalid("WEBHOOK_URL", "must be an HTTPS origin without credentials, a path, a query, or a fragment");
  }

  const webhookSecret = env.WEBHOOK_SECRET ?? "";
  if (!/^[A-Za-z0-9_-]{1,256}$/.test(webhookSecret)) {
    invalid("WEBHOOK_SECRET", "must contain 1 to 256 letters, digits, underscores, or hyphens");
  }

  return { ...common, mode, port, webhookUrl: `${url.origin}${webhookPath}`, webhookSecret };
}
