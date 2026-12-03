import { randomInt } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, it } from "vitest";
import { readDatabaseUrl } from "../src/core/config.ts";
import { createPool, PostgresRepository } from "../src/storage/postgres.ts";

it.runIf(process.env.RUN_POSTGRES_TESTS === "1")(
  "stores, scopes and revokes grants in the migrated local PostgreSQL database",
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
        await repo.grantPermissions(a, 42, [
          "test_feature",
          "test_other",
          "test_feature",
        ]);
        await repo.grantPermissions(b, 42, ["test_feature"]);
        const legacy = ["welcome", "notes", "filters", "pins", "purges"];
        await repo.grantPermissions(a, 42, legacy);
        await repo.grantPermissions(b, 43, legacy);
        const migration = await readFile(
          new URL(
            "../src/storage/migrations/006_remove_group_management_grants.sql",
            import.meta.url,
          ),
          "utf8",
        );
        await client.query(migration);
        expect(await repo.listGrants(b)).toEqual([
          { userId: 42, permission: "test_feature" },
        ]);
        expect(await repo.hasPermission(a, 42, "test_feature")).toBe(true);
        expect(await repo.hasPermission(b, 42, "test_other")).toBe(false);
        expect(await repo.hasPermission(a, 43, "test_feature")).toBe(false);
        expect(await repo.listGrants(a)).toEqual([
          { userId: 42, permission: "test_feature" },
          { userId: 42, permission: "test_other" },
        ]);
        await repo.revokePermissions(a, 42, ["test_feature"]);
        expect(await repo.hasPermission(a, 42, "test_feature")).toBe(false);
        expect(await repo.hasPermission(a, 42, "test_other")).toBe(true);
        await repo.revokePermissions(a, 42);
        expect(await repo.listGrants(a)).toEqual([]);
        expect(await repo.hasPermission(b, 42, "test_feature")).toBe(true);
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
