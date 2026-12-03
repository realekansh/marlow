import { randomInt } from "node:crypto";
import { expect, it } from "vitest";
import { readDatabaseUrl } from "../src/core/config.ts";
import { longestMatch } from "../src/features/filters/trigger.ts";
import type { TemplateSource } from "../src/format/index.ts";
import { createPool, PostgresRepository } from "../src/storage/postgres.ts";

it.runIf(process.env.RUN_POSTGRES_TESTS === "1")(
  "round-trips chat-scoped filters through the migrated local PostgreSQL test database",
  async () => {
    const connection = readDatabaseUrl(process.env);
    expect(["localhost", "127.0.0.1", "[::1]"]).toContain(
      new URL(connection).hostname,
    );
    const pool = createPool(connection);
    try {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const repo = new PostgresRepository(client);
        const a = -1_000_000_000_000 - randomInt(1_000_000_000);
        const b = a - 1;
        const trigger = "नमस्ते [c++]";
        const source: TemplateSource = {
          text: "Hi {first}",
          entities: [{ type: "bold", offset: 0, length: 10 }],
          media: { type: "photo", fileId: "example-test-file-id" },
        };

        await repo.saveFilter(b, trigger, { text: "Group B" });
        expect(await repo.listFilters(a)).toEqual([]);
        expect(await repo.removeFilter(a, trigger)).toBe(false);
        const count = await repo.countFilters();
        await repo.saveFilter(a, trigger, source);
        expect(await repo.countFilters()).toBe(count + 1);
        const filters = await repo.listFilters(a);
        expect(filters).toEqual([{ trigger, source }]);
        expect(longestMatch("दोस्त, नमस्ते [C++]!", filters)?.source).toEqual(
          source,
        );
        expect(longestMatch("नमस्ते [C++]जी", filters)).toBeUndefined();
        await repo.saveFilter(a, trigger, { text: "Replacement" });
        expect(await repo.countFilters()).toBe(count + 1);
        expect(await repo.listFilters(a)).toEqual([
          { trigger, source: { text: "Replacement" } },
        ]);
        expect(await repo.removeFilter(a, trigger)).toBe(true);
        expect(await repo.listFilters(a)).toEqual([]);
        expect(await repo.listFilters(b)).toEqual([
          { trigger, source: { text: "Group B" } },
        ]);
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
