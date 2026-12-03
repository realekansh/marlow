export function logInfo(event: string): void {
  console.info(JSON.stringify({ level: "info", event }));
}

export function logError(event: string, fields: { updateId?: number; apiCode?: number } = {}): void {
  console.error(JSON.stringify({ level: "error", event, ...fields }));
}
