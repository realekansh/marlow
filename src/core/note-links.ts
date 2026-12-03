import { createHmac, timingSafeEqual } from "node:crypto";
import { FormattingError, normalizeNoteName } from "../format/index.ts";

export const noteLinkPrefix = "n_";
const signedPayload =
  /^n_([A-Za-z0-9_-]{11})_([a-z0-9_-]{1,32})_([A-Za-z0-9_-]{16})$/;

function isGroupId(chatId: number): boolean {
  return Number.isSafeInteger(chatId) && chatId < 0;
}

export function createNoteLinkCodec(secret: string) {
  function signature(body: string): string {
    return createHmac("sha256", secret)
      .update("telegram-note-start:" + body)
      .digest()
      .subarray(0, 12)
      .toString("base64url");
  }

  return {
    encode(chatId: number, name: string): string {
      const normalized = normalizeNoteName(name);
      if (!isGroupId(chatId) || !normalized) {
        throw new FormattingError(
          "This note button needs a valid source group and note name.",
        );
      }
      const bytes = Buffer.alloc(8);
      bytes.writeBigInt64BE(BigInt(chatId));
      const body = `${bytes.toString("base64url")}_${normalized}`;
      return `${noteLinkPrefix}${body}_${signature(body)}`;
    },
    decode(payload: string): { chatId: number; name: string } | undefined {
      const match = signedPayload.exec(payload);
      if (!match) return;
      const [, groupKey, name, tag] = match;
      const expected = signature(`${groupKey}_${name}`);
      if (!timingSafeEqual(Buffer.from(tag), Buffer.from(expected))) return;

      const chatId = Number(
        Buffer.from(groupKey, "base64url").readBigInt64BE(),
      );
      if (isGroupId(chatId)) return { chatId, name };
    },
  };
}

export type NoteLinkCodec = ReturnType<typeof createNoteLinkCodec>;
