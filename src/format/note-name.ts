export function normalizeNoteName(value: string): string | undefined {
  return /^[A-Za-z0-9_-]{1,32}$/.test(value) ? value.toLowerCase() : undefined;
}
