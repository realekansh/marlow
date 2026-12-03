import { describe, expect, it } from "vitest";
import { readConfig, readDatabaseUrl } from "../src/core/config.ts";

const env = { BOT_TOKEN: "123:synthetic_token", OWNER_ID: "42", DATABASE_URL: "postgresql://localhost/bot" };

describe("configuration", () => {
  it("defaults to polling and ignores webhook fields", () => {
    expect(readConfig({ ...env, WEBHOOK_URL: "", WEBHOOK_SECRET: "" })).toEqual({
      botToken: env.BOT_TOKEN,
      ownerId: 42,
      databaseUrl: env.DATABASE_URL,
      mode: "polling",
    });
  });

  it("validates and builds the webhook endpoint", () => {
    expect(readConfig({
      ...env,
      MODE: "webhook",
      WEBHOOK_URL: "https://bot.example/",
      WEBHOOK_SECRET: "example_secret",
      PORT: "8080",
    })).toMatchObject({
      mode: "webhook",
      webhookUrl: "https://bot.example/telegram/webhook",
      webhookSecret: "example_secret",
      port: 8080,
    });
  });

  it.each([
    ["BOT_TOKEN", ""],
    ["OWNER_ID", "0"],
    ["OWNER_ID", "9007199254740993"],
    ["DATABASE_URL", "https://example.test"],
    ["MODE", "both"],
    ["PORT", "65536"],
  ])("rejects invalid %s without printing its value", (key, value) => {
    expect(() => readConfig({ ...env, [key]: value })).toThrow(new RegExp(`^${key} `));
  });

  it.each([
    ["WEBHOOK_URL", "http://bot.example"],
    ["WEBHOOK_URL", "https://bot.example/path"],
    ["WEBHOOK_URL", "https://someone:secret@bot.example"],
    ["WEBHOOK_SECRET", ""],
    ["WEBHOOK_SECRET", "invalid secret"],
  ])("rejects invalid webhook %s", (key, value) => {
    expect(() => readConfig({
      ...env,
      MODE: "webhook",
      WEBHOOK_URL: "https://bot.example",
      WEBHOOK_SECRET: "test_secret",
      [key]: value,
    })).toThrow(new RegExp(`^${key} `));
  });

  it("can validate migration configuration with only a database URL", () => {
    expect(readDatabaseUrl({ DATABASE_URL: env.DATABASE_URL })).toBe(env.DATABASE_URL);
  });
});
