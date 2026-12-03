import { readdir, readFile } from "node:fs/promises";
import { ConfigError, readDatabaseUrl } from "../core/config.ts";
import { logError, logInfo } from "../core/logger.ts";
import { createPool } from "./postgres.ts";

async function migrate(): Promise<void> {
  const pool = createPool(readDatabaseUrl(process.env));

  try {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(841426205)");
      await client.query("CREATE TABLE IF NOT EXISTS bot_migrations (name text PRIMARY KEY)");
      const applied = await client.query<{ name: string }>("SELECT name FROM bot_migrations");
      const names = new Set(applied.rows.map(({ name }) => name));
      const directory = new URL("./migrations/", import.meta.url);

      for (const file of (await readdir(directory)).filter((name) => name.endsWith(".sql")).sort()) {
        if (names.has(file)) continue;
        await client.query(await readFile(new URL(file, directory), "utf8"));
        await client.query("INSERT INTO bot_migrations (name) VALUES ($1)", [file]);
      }

      await client.query("COMMIT");
    } finally {
      // Destroy the dedicated connection. Postgres rolls back an open transaction on disconnect.
      client.release(true);
    }
  } finally {
    await pool.end();
  }
}

try {
  await migrate();
  logInfo("Migrations complete");
} catch (error) {
  logError(error instanceof ConfigError ? error.message : "Migration failed");
  process.exitCode = 1;
}
