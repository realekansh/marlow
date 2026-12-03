import pg, { type Pool } from "pg";
import type { TemplateSource } from "../format/index.ts";
import type {
  Grant,
  Repository,
  SavedFilter,
  WelcomeSettings,
} from "./repository.ts";

export function createPool(connectionString: string): Pool {
  return new pg.Pool({
    connectionString,
    connectionTimeoutMillis: 5000,
    query_timeout: 5000,
    statement_timeout: 5000,
  });
}

export class PostgresRepository implements Repository {
  private readonly pool: Pick<Pool, "query">;

  constructor(pool: Pick<Pool, "query">) {
    this.pool = pool;
  }

  async recordGroup(chatId: number): Promise<void> {
    await this.pool.query(
      "INSERT INTO bot_groups (chat_id) VALUES ($1) ON CONFLICT (chat_id) DO NOTHING",
      [chatId],
    );
  }

  async countGroups(): Promise<number> {
    const result = await this.pool.query<{ count: string }>(
      "SELECT count(*) FROM bot_groups",
    );
    return Number(result.rows[0].count);
  }

  async getWelcome(chatId: number): Promise<WelcomeSettings> {
    const {
      rows: [row],
    } = await this.pool.query<{
      enabled: boolean;
      template: TemplateSource | null;
    }>("SELECT enabled, template FROM bot_welcomes WHERE chat_id = $1", [
      chatId,
    ]);
    return {
      enabled: row?.enabled ?? false,
      ...(row?.template && { source: row.template }),
    };
  }

  async setWelcomeEnabled(chatId: number, enabled: boolean): Promise<void> {
    await this.pool.query(
      `INSERT INTO bot_welcomes (chat_id, enabled) VALUES ($1, $2)
       ON CONFLICT (chat_id) DO UPDATE SET enabled = EXCLUDED.enabled`,
      [chatId, enabled],
    );
  }

  async saveWelcome(chatId: number, source: TemplateSource): Promise<void> {
    await this.pool.query(
      `INSERT INTO bot_welcomes (chat_id, template) VALUES ($1, $2)
       ON CONFLICT (chat_id) DO UPDATE SET template = EXCLUDED.template`,
      [chatId, JSON.stringify(source)],
    );
  }

  async resetWelcome(chatId: number): Promise<void> {
    await this.pool.query(
      "UPDATE bot_welcomes SET template = NULL WHERE chat_id = $1",
      [chatId],
    );
  }

  async saveNote(
    chatId: number,
    name: string,
    source: TemplateSource,
  ): Promise<void> {
    await this.pool.query(
      `INSERT INTO bot_notes (chat_id, name, template) VALUES ($1, $2, $3)
       ON CONFLICT (chat_id, name) DO UPDATE SET template = EXCLUDED.template`,
      [chatId, name, JSON.stringify(source)],
    );
  }

  async getNote(
    chatId: number,
    name: string,
  ): Promise<TemplateSource | undefined> {
    const {
      rows: [row],
    } = await this.pool.query<{ template: TemplateSource }>(
      "SELECT template FROM bot_notes WHERE chat_id = $1 AND name = $2",
      [chatId, name],
    );
    return row?.template;
  }

  async listNotes(chatId: number): Promise<string[]> {
    const { rows } = await this.pool.query<{ name: string }>(
      'SELECT name FROM bot_notes WHERE chat_id = $1 ORDER BY name COLLATE "C"',
      [chatId],
    );
    return rows.map(({ name }) => name);
  }

  async clearNote(chatId: number, name: string): Promise<boolean> {
    const result = await this.pool.query(
      "DELETE FROM bot_notes WHERE chat_id = $1 AND name = $2",
      [chatId, name],
    );
    return result.rowCount === 1;
  }

  async countNotes(): Promise<number> {
    const {
      rows: [row],
    } = await this.pool.query<{ count: string }>(
      "SELECT count(*) FROM bot_notes",
    );
    return Number(row.count);
  }

  async saveFilter(
    chatId: number,
    trigger: string,
    source: TemplateSource,
  ): Promise<void> {
    await this.pool.query(
      `INSERT INTO bot_filters (chat_id, trigger, template) VALUES ($1, $2, $3)
       ON CONFLICT (chat_id, trigger) DO UPDATE SET template = EXCLUDED.template`,
      [chatId, trigger, JSON.stringify(source)],
    );
  }

  async listFilters(chatId: number): Promise<SavedFilter[]> {
    const { rows } = await this.pool.query<SavedFilter>(
      "SELECT trigger, template AS source FROM bot_filters WHERE chat_id = $1",
      [chatId],
    );
    return rows;
  }

  async removeFilter(chatId: number, trigger: string): Promise<boolean> {
    const result = await this.pool.query(
      "DELETE FROM bot_filters WHERE chat_id = $1 AND trigger = $2",
      [chatId, trigger],
    );
    return result.rowCount === 1;
  }

  async countFilters(): Promise<number> {
    const {
      rows: [row],
    } = await this.pool.query<{ count: string }>(
      "SELECT count(*) FROM bot_filters",
    );
    return Number(row.count);
  }

  async hasPermission(
    chatId: number,
    userId: number,
    permission: string,
  ): Promise<boolean> {
    const {
      rows: [row],
    } = await this.pool.query<{ allowed: boolean }>(
      "SELECT EXISTS (SELECT 1 FROM bot_grants WHERE chat_id = $1 AND user_id = $2 AND permission = $3) AS allowed",
      [chatId, userId, permission],
    );
    return row.allowed;
  }

  async grantPermissions(
    chatId: number,
    userId: number,
    permissions: readonly string[],
  ): Promise<void> {
    await this.pool.query(
      `INSERT INTO bot_grants (chat_id, user_id, permission)
       SELECT $1::bigint, $2::bigint, value FROM unnest($3::text[]) AS value
       ON CONFLICT (chat_id, user_id, permission) DO NOTHING`,
      [chatId, userId, permissions],
    );
  }

  async revokePermissions(
    chatId: number,
    userId: number,
    permissions?: readonly string[],
  ): Promise<void> {
    await this.pool.query(
      `DELETE FROM bot_grants WHERE chat_id = $1 AND user_id = $2
       AND ($3::text[] IS NULL OR permission = ANY($3::text[]))`,
      [chatId, userId, permissions ?? null],
    );
  }

  async listGrants(chatId: number): Promise<Grant[]> {
    const { rows } = await this.pool.query<{
      user_id: string;
      permission: string;
    }>(
      "SELECT user_id, permission FROM bot_grants WHERE chat_id = $1 ORDER BY user_id, permission",
      [chatId],
    );
    return rows.map(({ user_id, permission }) => ({
      userId: Number(user_id),
      permission,
    }));
  }
}
