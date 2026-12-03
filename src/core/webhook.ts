import { timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { Update } from "grammy/types";
import { webhookPath } from "./config.ts";
import { logError } from "./logger.ts";

const maxBodyBytes = 1024 * 1024;

type WebhookOptions = {
  secret: string;
  handleUpdate: (update: Update) => Promise<void>;
  acknowledged: (updateId: number) => void;
};

export function createWebhookServer({ secret, handleUpdate, acknowledged }: WebhookOptions): Server {
  const expected = Buffer.from(secret);

  async function receive(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.url !== webhookPath) {
      res.writeHead(404).end();
      return;
    }
    if (req.method !== "POST") {
      res.writeHead(405, { Allow: "POST" }).end();
      return;
    }

    const token = req.headers["x-telegram-bot-api-secret-token"];
    const provided = typeof token === "string" ? Buffer.from(token) : Buffer.alloc(0);
    if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
      res.writeHead(401).end();
      return;
    }

    const chunks: Buffer[] = [];
    let bytes = 0;
    for await (const chunk of req.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
      bytes += chunk.length;
      if (bytes > maxBodyBytes) {
        res.writeHead(413, { Connection: "close" }).end();
        return;
      }
      chunks.push(chunk);
    }

    let data: unknown;
    try {
      data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      res.writeHead(400).end();
      return;
    }
    if (
      typeof data !== "object" ||
      data === null ||
      !("update_id" in data) ||
      typeof data.update_id !== "number" ||
      !Number.isSafeInteger(data.update_id) ||
      data.update_id < 1
    ) {
      res.writeHead(400).end();
      return;
    }

    // The secret authenticates the Telegram payload. The check above covers the field we use here.
    const update = data as Update;
    await handleUpdate(update);
    res.once("finish", () => acknowledged(update.update_id));
    res.writeHead(200).end();
  }

  return createServer((req, res) => {
    void receive(req, res).catch(() => {
      logError("Webhook request failed");
      if (!res.headersSent && !res.destroyed) res.writeHead(500).end();
    });
  });
}
