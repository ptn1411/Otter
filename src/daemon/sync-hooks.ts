/**
 * Hook pub/sub nhẹ để các store (ai-memory, bookmarks, skill-links, custom-commands,
 * tool-groups, mcp-gateway, tool-prefs) báo thay đổi lên Account Cloud Sync
 * mà không tạo vòng phụ thuộc import.
 */
import type { Database } from "bun:sqlite";

type AutoSyncListener = (kind: string) => void;

let listener: AutoSyncListener | null = null;
let suppressDepth = 0;

export function registerAutoSyncHook(fn: AutoSyncListener | null): void {
  listener = fn;
}

export function notifyDataChanged(kind: string): void {
  if (suppressDepth > 0 || !listener) return;
  try {
    listener(kind);
  } catch {}
}

export async function withoutAutoSync<T>(fn: () => Promise<T>): Promise<T> {
  suppressDepth++;
  try {
    return await fn();
  } finally {
    suppressDepth = Math.max(0, suppressDepth - 1);
  }
}

export function withoutAutoSyncSync<T>(fn: () => T): T {
  suppressDepth++;
  try {
    return fn();
  } finally {
    suppressDepth = Math.max(0, suppressDepth - 1);
  }
}

export function getActiveOwnerUid(db: Database): string | null {
  try {
    const row = db
      .query("SELECT value FROM account_sync_meta WHERE key = 'last_synced_uid'")
      .get() as { value?: string } | null;
    const v = (row?.value || "").trim();
    return v || null;
  } catch {
    return null;
  }
}
