import { randomInt } from "node:crypto";
import { expect, it } from "vitest";
import { readDatabaseUrl } from "../src/core/config.ts";
import type { TemplateSource } from "../src/format/index.ts";
import { createPool, PostgresRepository } from "../src/storage/postgres.ts";

it.runIf(process.env.RUN_POSTGRES_TESTS === "1")(
  "round-trips Notes through the migrated local PostgreSQL test database",
  async () => {
    const connectionString = readDatabaseUrl(process.env);
    const url = new URL(connectionString);
    expect(["localhost", "127.0.0.1", "[::1]"]).toContain(url.hostname);
    const pool = createPool(connectionString);
    try {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const notes = new PostgresRepository(client);
        const a = -1_000_000_000_000 - randomInt(1_000_000_000);
        const b = a - 1;
        const source: TemplateSource = {
          text: "Hi [Open](buttonurl://#rules)",
          entities: [{ type: "bold", offset: 0, length: 2 }],
          media: { type: "photo", fileId: "example-test-file-id" },
        };

        await notes.saveNote(b, "rules", { text: "Group B text" });
        expect(await notes.getNote(a, "rules")).toBeUndefined();
        expect(await notes.listNotes(a)).toEqual([]);
        expect(await notes.clearNote(a, "rules")).toBe(false);
        const count = await notes.countNotes();
        await notes.saveNote(a, "rules", source);
        expect(await notes.countNotes()).toBe(count + 1);
        expect(await notes.getNote(a, "rules")).toEqual(source);
        expect(await notes.listNotes(a)).toEqual(["rules"]);
        await notes.saveNote(a, "rules", { text: "Updated group A" });
        expect(await notes.countNotes()).toBe(count + 1);
        expect(await notes.getNote(a, "rules")).toEqual({
          text: "Updated group A",
        });
        expect(await notes.clearNote(a, "rules")).toBe(true);
        expect(await notes.getNote(a, "rules")).toBeUndefined();
        expect(await notes.getNote(b, "rules")).toEqual({
          text: "Group B text",
        });
      } finally {
        try {
          await client.query("ROLLBACK");
        } finally {
          client.release(true);
        }
      }
    } finally {
      await pool.end();
    }
  },
);
