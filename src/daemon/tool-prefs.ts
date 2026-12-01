import type { Database } from "bun:sqlite";
import { getActiveOwnerUid, notifyDataChanged } from "./sync-hooks";

export interface ToolPref {
  toolName: string;
  server: string;
  groupId: string | null;
  pinned: boolean;
  useCount: number;
  lastUsedAt: number | null;
  ownerUid?: string | null;
  updatedAt: number;
  deletedAt?: number | null;
}

const SKIP_TRACKED_TOOLS = new Set([
  "mcp_search_tools",
  "mcp_get_tool_schema",
  "tool_groups_list",
  "tool_groups_set",
]);

function rowToToolPref(row: any): ToolPref {
  return {
    toolName: row.tool_name,
    server: row.server || "otter_core",
    groupId: row.group_id ?? null,
    pinned: Boolean(row.pinned),
    useCount: Number(row.use_count || 0),
    lastUsedAt: row.last_used_at != null ? Number(row.last_used_at) : null,
    ownerUid: row.owner_uid ?? null,
    updatedAt: Number(row.updated_at),
    deletedAt: row.deleted_at != null ? Number(row.deleted_at) : null,
  };
}

export function recordToolUsage(
  db: Database,
  toolName: string,
  server = "otter_core",
  groupId: string | null = null
): void {
  const clean = (toolName || "").trim();
  if (!clean || SKIP_TRACKED_TOOLS.has(clean)) return;
  const now = Date.now();
  const ownerUid = getActiveOwnerUid(db);
  db.query(`
    INSERT INTO tool_usage_prefs (tool_name, server, group_id, pinned, use_count, last_used_at, owner_uid, updated_at, deleted_at)
    VALUES (?, ?, ?, 0, 1, ?, ?, ?, NULL)
    ON CONFLICT(tool_name) DO UPDATE SET
      server = CASE WHEN excluded.server != '' THEN excluded.server ELSE tool_usage_prefs.server END,
      group_id = COALESCE(excluded.group_id, tool_usage_prefs.group_id),
      use_count = tool_usage_prefs.use_count + 1,
      last_used_at = excluded.last_used_at,
      owner_uid = COALESCE(tool_usage_prefs.owner_uid, excluded.owner_uid),
      updated_at = excluded.updated_at,
      deleted_at = NULL
  `).run(clean, server || "otter_core", groupId, now, ownerUid, now);
  notifyDataChanged("sync.tool_prefs");
}

export function togglePinTool(
  db: Database,
  toolName: string,
  pinned?: boolean,
  server = "otter_core",
  groupId: string | null = null
): ToolPref {
  const clean = (toolName || "").trim();
  if (!clean) throw new Error("Thiếu toolName");
  const existing = db
    .query("SELECT * FROM tool_usage_prefs WHERE tool_name = ? AND deleted_at IS NULL")
    .get(clean) as any;
  const nextPinned = pinned !== undefined ? (pinned ? 1 : 0) : existing?.pinned ? 0 : 1;
  const now = Date.now();
  const ownerUid = getActiveOwnerUid(db);
  db.query(`
    INSERT INTO tool_usage_prefs (tool_name, server, group_id, pinned, use_count, last_used_at, owner_uid, updated_at, deleted_at)
    VALUES (?, ?, ?, ?, 0, NULL, ?, ?, NULL)
    ON CONFLICT(tool_name) DO UPDATE SET
      pinned = excluded.pinned,
      server = COALESCE(NULLIF(excluded.server, ''), tool_usage_prefs.server),
      group_id = COALESCE(excluded.group_id, tool_usage_prefs.group_id),
      owner_uid = COALESCE(tool_usage_prefs.owner_uid, excluded.owner_uid),
      updated_at = excluded.updated_at,
      deleted_at = NULL
  `).run(clean, server || "otter_core", groupId, nextPinned, ownerUid, now);

  notifyDataChanged("sync.tool_prefs");
  const row = db.query("SELECT * FROM tool_usage_prefs WHERE tool_name = ?").get(clean) as any;
  return rowToToolPref(row);
}

export function listToolPrefs(
  db: Database,
  opts?: { pinnedOnly?: boolean; limit?: number }
): ToolPref[] {
  const limit = Math.min(Math.max(opts?.limit ?? 100, 1), 500);
  let sql = "SELECT * FROM tool_usage_prefs WHERE deleted_at IS NULL";
  if (opts?.pinnedOnly) sql += " AND pinned = 1";
  sql += " ORDER BY pinned DESC, use_count DESC, updated_at DESC LIMIT ?";
  const rows = db.query(sql).all(limit) as any[];
  return rows.map(rowToToolPref);
}

export function getToolPrefBoostMap(db: Database): Map<string, { pinned: boolean; useCount: number }> {
  const map = new Map<string, { pinned: boolean; useCount: number }>();
  try {
    const rows = db
      .query("SELECT tool_name, pinned, use_count FROM tool_usage_prefs WHERE deleted_at IS NULL")
      .all() as Array<{ tool_name: string; pinned: number; use_count: number }>;
    for (const r of rows) {
      map.set(r.tool_name, { pinned: Boolean(r.pinned), useCount: Number(r.use_count || 0) });
    }
  } catch {}
  return map;
}

export function listToolPrefsForSync(db: Database): ToolPref[] {
  const rows = db.query("SELECT * FROM tool_usage_prefs ORDER BY updated_at DESC").all() as any[];
  return rows.map(rowToToolPref);
}

export function applySyncedToolPrefs(db: Database, items: ToolPref[], ownerUid: string | null): void {
  const stmt = db.prepare(`
    INSERT INTO tool_usage_prefs (tool_name, server, group_id, pinned, use_count, last_used_at, owner_uid, updated_at, deleted_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(tool_name) DO UPDATE SET
      server = excluded.server,
      group_id = excluded.group_id,
      pinned = excluded.pinned,
      use_count = excluded.use_count,
      last_used_at = excluded.last_used_at,
      owner_uid = COALESCE(excluded.owner_uid, tool_usage_prefs.owner_uid),
      updated_at = excluded.updated_at,
      deleted_at = excluded.deleted_at
  `);
  const tx = db.transaction((rows: ToolPref[]) => {
    for (const p of rows) {
      stmt.run(
        p.toolName,
        p.server || "otter_core",
        p.groupId ?? null,
        p.pinned ? 1 : 0,
        Number(p.useCount || 0),
        p.lastUsedAt ?? null,
        p.ownerUid ?? ownerUid ?? null,
        Number(p.updatedAt || Date.now()),
        p.deletedAt ?? null
      );
    }
  });
  tx(items);
}
