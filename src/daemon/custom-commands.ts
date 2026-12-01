import type { Database } from "bun:sqlite";
import { getActiveOwnerUid, notifyDataChanged } from "./sync-hooks";

export interface CustomCommand {
  id: string;
  slash: string;
  icon: string;
  category: string;
  title: string;
  description: string;
  promptTemplate: string;
  isPinned: boolean;
  usageCount: number;
  ownerUid?: string | null;
  createdAt: number;
  updatedAt: number;
  deletedAt?: number | null;
}

export interface SaveCustomCommandInput {
  id?: string;
  slash: string;
  icon?: string;
  category?: string;
  title: string;
  description?: string;
  promptTemplate: string;
  isPinned?: boolean;
}

const ensuredDbs = new WeakSet<Database>();
function ensureColumns(db: Database): void {
  if (ensuredDbs.has(db)) return;
  try {
    const cols = db.query("PRAGMA table_info(custom_commands)").all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === "deleted_at")) db.run("ALTER TABLE custom_commands ADD COLUMN deleted_at INTEGER");
    if (!cols.some((c) => c.name === "owner_uid")) db.run("ALTER TABLE custom_commands ADD COLUMN owner_uid TEXT");
  } catch {}
  ensuredDbs.add(db);
}

export function normalizeSlash(slash: string): string {
  let s = (slash || "").trim().toLowerCase();
  if (!s.startsWith("/")) {
    s = "/" + s;
  }
  return "/" + s.slice(1).replace(/[^a-z0-9_\-]/g, "");
}

function rowToCustomCommand(row: any): CustomCommand {
  return {
    id: row.id,
    slash: row.slash,
    icon: row.icon || "⚡",
    category: row.category || "Tập lệnh của tôi",
    title: row.title,
    description: row.description || "",
    promptTemplate: row.prompt_template,
    isPinned: Boolean(row.is_pinned),
    usageCount: Number(row.usage_count || 0),
    ownerUid: row.owner_uid ?? null,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    deletedAt: row.deleted_at != null ? Number(row.deleted_at) : null,
  };
}

/**
 * Lưu hoặc cập nhật một tập lệnh tùy chỉnh
 */
export function saveCustomCommand(db: Database, input: SaveCustomCommandInput): CustomCommand {
  ensureColumns(db);
  const slash = normalizeSlash(input.slash);
  if (!slash || slash === "/") {
    throw new Error("Tên lệnh slash không hợp lệ. Ví dụ: /vpscheck hoặc /mydeploy");
  }

  const title = (input.title || "").trim();
  if (!title) {
    throw new Error("Tiêu đề tập lệnh không được để trống.");
  }

  const promptTemplate = (input.promptTemplate || "").trim();
  if (!promptTemplate) {
    throw new Error("Nội dung prompt mẫu (promptTemplate) không được để trống.");
  }

  const icon = (input.icon || "⚡").trim();
  const category = (input.category || "Tập lệnh của tôi").trim();
  const description = (input.description || "").trim();
  const isPinned = input.isPinned ? 1 : 0;
  const now = Date.now();
  const id = input.id || "cmd-" + now + "-" + Math.random().toString(36).slice(2, 7);
  const ownerUid = getActiveOwnerUid(db);

  db.query(`
    INSERT INTO custom_commands (id, slash, icon, category, title, description, prompt_template, is_pinned, usage_count, owner_uid, created_at, updated_at, deleted_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, NULL)
    ON CONFLICT(slash) DO UPDATE SET
      icon = excluded.icon,
      category = excluded.category,
      title = excluded.title,
      description = CASE WHEN excluded.description != '' THEN excluded.description ELSE custom_commands.description END,
      prompt_template = excluded.prompt_template,
      is_pinned = CASE WHEN excluded.is_pinned != 0 THEN excluded.is_pinned ELSE custom_commands.is_pinned END,
      owner_uid = COALESCE(custom_commands.owner_uid, excluded.owner_uid),
      updated_at = excluded.updated_at,
      deleted_at = NULL
  `).run(id, slash, icon, category, title, description, promptTemplate, isPinned, ownerUid, now, now);

  const row = db.query("SELECT * FROM custom_commands WHERE slash = ?").get(slash) as any;
  notifyDataChanged("sync.commands");
  return rowToCustomCommand(row);
}

/**
 * Lấy danh sách tập lệnh tùy chỉnh (sắp xếp: ghim lên đầu, sau đó theo tần suất sử dụng & thời gian cập nhật)
 */
export function listCustomCommands(db: Database, pinnedOnly = false): CustomCommand[] {
  ensureColumns(db);
  let sql = "SELECT * FROM custom_commands WHERE deleted_at IS NULL";
  if (pinnedOnly) {
    sql += " AND is_pinned = 1";
  }
  sql += " ORDER BY is_pinned DESC, usage_count DESC, updated_at DESC";

  const rows = db.query(sql).all() as any[];
  return rows.map(rowToCustomCommand);
}

/**
 * Lấy chi tiết tập lệnh theo ID hoặc tên Slash
 */
export function getCustomCommand(db: Database, idOrSlash: string): CustomCommand | null {
  ensureColumns(db);
  const norm = idOrSlash.startsWith("/") ? normalizeSlash(idOrSlash) : idOrSlash;
  const row = db
    .query("SELECT * FROM custom_commands WHERE (id = ? OR slash = ?) AND deleted_at IS NULL")
    .get(norm, norm) as any;
  if (!row) return null;
  return rowToCustomCommand(row);
}

/**
 * Xóa mềm một tập lệnh tùy chỉnh (giữ tombstone để đồng bộ)
 */
export function deleteCustomCommand(db: Database, idOrSlash: string): boolean {
  ensureColumns(db);
  const norm = idOrSlash.startsWith("/") ? normalizeSlash(idOrSlash) : idOrSlash;
  const now = Date.now();
  const res = db
    .query("UPDATE custom_commands SET deleted_at = ?, updated_at = ? WHERE (id = ? OR slash = ?) AND deleted_at IS NULL")
    .run(now, now, norm, norm);
  if (res.changes > 0) {
    notifyDataChanged("sync.commands");
    return true;
  }
  return false;
}

/**
 * Bật/tắt ghim (Pin) một tập lệnh ra ngoài thanh công cụ nhanh
 */
export function togglePinCustomCommand(db: Database, idOrSlash: string, pinned?: boolean): CustomCommand | null {
  ensureColumns(db);
  const existing = getCustomCommand(db, idOrSlash);
  if (!existing) return null;

  const newPinned = pinned !== undefined ? (pinned ? 1 : 0) : (existing.isPinned ? 0 : 1);
  const now = Date.now();

  db.query("UPDATE custom_commands SET is_pinned = ?, updated_at = ? WHERE id = ?").run(newPinned, now, existing.id);
  notifyDataChanged("sync.commands");

  return getCustomCommand(db, existing.id);
}

/**
 * Tăng lượt sử dụng khi người dùng kích hoạt lệnh
 */
export function incrementCommandUsage(db: Database, idOrSlash: string): void {
  ensureColumns(db);
  const norm = idOrSlash.startsWith("/") ? normalizeSlash(idOrSlash) : idOrSlash;
  const res = db
    .query("UPDATE custom_commands SET usage_count = usage_count + 1, updated_at = ? WHERE (id = ? OR slash = ?) AND deleted_at IS NULL")
    .run(Date.now(), norm, norm);
  if (res.changes > 0) {
    notifyDataChanged("sync.commands");
  }
}

export function listCustomCommandsForSync(db: Database): CustomCommand[] {
  ensureColumns(db);
  const rows = db.query("SELECT * FROM custom_commands ORDER BY updated_at DESC").all() as any[];
  return rows.map(rowToCustomCommand);
}

export function applySyncedCommands(db: Database, items: CustomCommand[], ownerUid: string | null): void {
  ensureColumns(db);
  const stmt = db.prepare(`
    INSERT INTO custom_commands (id, slash, icon, category, title, description, prompt_template, is_pinned, usage_count, owner_uid, created_at, updated_at, deleted_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(slash) DO UPDATE SET
      id = excluded.id,
      icon = excluded.icon,
      category = excluded.category,
      title = excluded.title,
      description = excluded.description,
      prompt_template = excluded.prompt_template,
      is_pinned = excluded.is_pinned,
      usage_count = excluded.usage_count,
      owner_uid = COALESCE(excluded.owner_uid, custom_commands.owner_uid),
      updated_at = excluded.updated_at,
      deleted_at = excluded.deleted_at
  `);
  const tx = db.transaction((rows: CustomCommand[]) => {
    for (const c of rows) {
      stmt.run(
        c.id,
        normalizeSlash(c.slash),
        c.icon || "⚡",
        c.category || "Tập lệnh của tôi",
        c.title,
        c.description || "",
        c.promptTemplate,
        c.isPinned ? 1 : 0,
        Number(c.usageCount || 0),
        c.ownerUid ?? ownerUid ?? null,
        Number(c.createdAt || c.updatedAt || Date.now()),
        Number(c.updatedAt || Date.now()),
        c.deletedAt ?? null
      );
    }
  });
  tx(items);
}
