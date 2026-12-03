import type { TemplateSource } from "../format/index.ts";
import type {
  Grant,
  Repository,
  SavedFilter,
  WelcomeSettings,
} from "./repository.ts";

export class MemoryRepository implements Repository {
  private readonly grants = new Map<number, Map<number, Set<string>>>();
  private readonly groups = new Set<number>();
  private readonly welcomes = new Map<number, WelcomeSettings>();
  private readonly notes = new Map<number, Map<string, TemplateSource>>();
  private readonly filters = new Map<number, Map<string, TemplateSource>>();

  async recordGroup(chatId: number): Promise<void> {
    this.groups.add(chatId);
  }

  async countGroups(): Promise<number> {
    return this.groups.size;
  }

  async getWelcome(chatId: number): Promise<WelcomeSettings> {
    return this.welcomes.get(chatId) ?? { enabled: false };
  }

  async setWelcomeEnabled(chatId: number, enabled: boolean): Promise<void> {
    this.welcomes.set(chatId, { ...this.welcomes.get(chatId), enabled });
  }

  async saveWelcome(chatId: number, source: TemplateSource): Promise<void> {
    this.welcomes.set(chatId, {
      enabled: this.welcomes.get(chatId)?.enabled ?? false,
      source,
    });
  }

  async resetWelcome(chatId: number): Promise<void> {
    const current = this.welcomes.get(chatId);
    if (current) this.welcomes.set(chatId, { enabled: current.enabled });
  }

  async saveNote(
    chatId: number,
    name: string,
    source: TemplateSource,
  ): Promise<void> {
    const notes = this.notes.get(chatId) ?? new Map<string, TemplateSource>();
    notes.set(name, source);
    this.notes.set(chatId, notes);
  }

  async getNote(
    chatId: number,
    name: string,
  ): Promise<TemplateSource | undefined> {
    return this.notes.get(chatId)?.get(name);
  }

  async listNotes(chatId: number): Promise<string[]> {
    return [...(this.notes.get(chatId)?.keys() ?? [])].sort();
  }

  async clearNote(chatId: number, name: string): Promise<boolean> {
    return this.notes.get(chatId)?.delete(name) ?? false;
  }

  async countNotes(): Promise<number> {
    let count = 0;
    for (const notes of this.notes.values()) count += notes.size;
    return count;
  }

  async saveFilter(
    chatId: number,
    trigger: string,
    source: TemplateSource,
  ): Promise<void> {
    const filters =
      this.filters.get(chatId) ?? new Map<string, TemplateSource>();
    filters.set(trigger, source);
    this.filters.set(chatId, filters);
  }

  async listFilters(chatId: number): Promise<SavedFilter[]> {
    return [...(this.filters.get(chatId) ?? [])].map(([trigger, source]) => ({
      trigger,
      source,
    }));
  }

  async removeFilter(chatId: number, trigger: string): Promise<boolean> {
    return this.filters.get(chatId)?.delete(trigger) ?? false;
  }

  async countFilters(): Promise<number> {
    let count = 0;
    for (const filters of this.filters.values()) count += filters.size;
    return count;
  }

  async hasPermission(
    chatId: number,
    userId: number,
    permission: string,
  ): Promise<boolean> {
    return this.grants.get(chatId)?.get(userId)?.has(permission) ?? false;
  }

  async grantPermissions(
    chatId: number,
    userId: number,
    permissions: readonly string[],
  ): Promise<void> {
    const chat = this.grants.get(chatId) ?? new Map<number, Set<string>>();
    const grants = chat.get(userId) ?? new Set<string>();
    for (const permission of permissions) grants.add(permission);
    chat.set(userId, grants);
    this.grants.set(chatId, chat);
  }

  async revokePermissions(
    chatId: number,
    userId: number,
    permissions?: readonly string[],
  ): Promise<void> {
    const chat = this.grants.get(chatId);
    if (!permissions) {
      chat?.delete(userId);
      return;
    }
    const grants = chat?.get(userId);
    for (const permission of permissions) grants?.delete(permission);
    if (!grants?.size) chat?.delete(userId);
  }

  async listGrants(chatId: number): Promise<Grant[]> {
    return [...(this.grants.get(chatId) ?? [])].flatMap(
      ([userId, permissions]) =>
        [...permissions].map((permission) => ({ userId, permission })),
    );
  }
}
