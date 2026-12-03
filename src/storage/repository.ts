import type { TemplateSource } from "../format/index.ts";

export type WelcomeSettings = { enabled: boolean; source?: TemplateSource };
export type SavedFilter = { trigger: string; source: TemplateSource };

export type Grant = { userId: number; permission: string };

export interface Repository {
  recordGroup(chatId: number): Promise<void>;
  countGroups(): Promise<number>;
  getWelcome(chatId: number): Promise<WelcomeSettings>;
  setWelcomeEnabled(chatId: number, enabled: boolean): Promise<void>;
  saveWelcome(chatId: number, source: TemplateSource): Promise<void>;
  resetWelcome(chatId: number): Promise<void>;
  saveNote(chatId: number, name: string, source: TemplateSource): Promise<void>;
  getNote(chatId: number, name: string): Promise<TemplateSource | undefined>;
  listNotes(chatId: number): Promise<string[]>;
  clearNote(chatId: number, name: string): Promise<boolean>;
  countNotes(): Promise<number>;
  saveFilter(
    chatId: number,
    trigger: string,
    source: TemplateSource,
  ): Promise<void>;
  listFilters(chatId: number): Promise<SavedFilter[]>;
  removeFilter(chatId: number, trigger: string): Promise<boolean>;
  countFilters(): Promise<number>;
  hasPermission(
    chatId: number,
    userId: number,
    permission: string,
  ): Promise<boolean>;
  grantPermissions(
    chatId: number,
    userId: number,
    permissions: readonly string[],
  ): Promise<void>;
  revokePermissions(
    chatId: number,
    userId: number,
    permissions?: readonly string[],
  ): Promise<void>;
  listGrants(chatId: number): Promise<Grant[]>;
}
