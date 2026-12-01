import type { Database } from "bun:sqlite";
import { getActiveOwnerUid, notifyDataChanged } from "./sync-hooks";

export interface Bookmark {
  id: string;
  url: string;
  title: string;
  description: string;
  tags: string[];
  ownerUid?: string | null;
  createdAt: number;
  updatedAt: number;
  deletedAt?: number | null;
}

export interface SaveBookmarkInput {
  id?: string;
  url: string;
  title: string;
  description?: string;
  tags?: string[] | string;
}

const ensuredDbs = new WeakSet<Database>();
function ensureColumns(db: Database): void {
  if (ensuredDbs.has(db)) return;
  try {
    const cols = db.query("PRAGMA table_info(bookmarks)").all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === "deleted_at")) db.run("ALTER TABLE bookmarks ADD COLUMN deleted_at INTEGER");
    if (!cols.some((c) => c.name === "owner_uid")) db.run("ALTER TABLE bookmarks ADD COLUMN owner_uid TEXT");
  } catch {}
  ensuredDbs.add(db);
}

function parseTags(rawTags: string | null | undefined): string[] {
  if (!rawTags) return [];
  try {
    const parsed = JSON.parse(rawTags);
    if (Array.isArray(parsed)) return parsed;
  } catch {}
  return rawTags
    .split(/[,;\s]+/)
    .map(t => t.trim().toLowerCase())
    .filter(Boolean);
}

function normalizeTagsInput(tags?: string[] | string): string {
  if (!tags) return JSON.stringify([]);
  if (Array.isArray(tags)) {
    const clean = Array.from(new Set(tags.map(t => String(t).trim().toLowerCase()).filter(Boolean)));
    return JSON.stringify(clean);
  }
  const clean = Array.from(new Set(tags.split(/[,;\s]+/).map(t => t.trim().toLowerCase()).filter(Boolean)));
  return JSON.stringify(clean);
}

function rowToBookmark(row: any): Bookmark {
  return {
    id: row.id,
    url: row.url,
    title: row.title,
    description: row.description || "",
    tags: parseTags(row.tags),
    ownerUid: row.owner_uid ?? null,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    deletedAt: row.deleted_at != null ? Number(row.deleted_at) : null,
  };
}

/**
 * Lưu mới hoặc cập nhật Bookmark
 */
export function saveBookmark(db: Database, input: SaveBookmarkInput): Bookmark {
  ensureColumns(db);
  let url = (input.url || "").trim();
  if (!url.startsWith("http://") && !url.startsWith("https://")) {
    url = "https://" + url;
  }

  const title = (input.title || "").trim() || url;
  const description = (input.description || "").trim();
  const tagsJson = normalizeTagsInput(input.tags);
  const now = Date.now();
  const id = input.id || "bm-" + now + "-" + Math.random().toString(36).slice(2, 7);
  const ownerUid = getActiveOwnerUid(db);

  db.query(`
    INSERT INTO bookmarks (id, url, title, description, tags, owner_uid, created_at, updated_at, deleted_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)
    ON CONFLICT(url) DO UPDATE SET
      title = excluded.title,
      description = CASE WHEN excluded.description != '' THEN excluded.description ELSE bookmarks.description END,
      tags = CASE WHEN excluded.tags != '[]' THEN excluded.tags ELSE bookmarks.tags END,
      owner_uid = COALESCE(bookmarks.owner_uid, excluded.owner_uid),
      updated_at = excluded.updated_at,
      deleted_at = NULL
  `).run(id, url, title, description, tagsJson, ownerUid, now, now);

  const row = db.query("SELECT * FROM bookmarks WHERE url = ?").get(url) as any;
  notifyDataChanged("sync.bookmarks");
  return rowToBookmark(row);
}

/**
 * Tìm kiếm Bookmark theo từ khóa liên quan (full-text matching trên title, description, tags, url)
 */
export function searchBookmarks(db: Database, query: string, limit = 10): Bookmark[] {
  ensureColumns(db);
  const q = (query || "").trim().toLowerCase();
  if (!q) {
    const rows = db.query("SELECT * FROM bookmarks WHERE deleted_at IS NULL ORDER BY created_at DESC LIMIT ?").all(limit) as any[];
    return rows.map(rowToBookmark);
  }

  const words = q.split(/\s+/).filter(w => w.length > 0);
  if (words.length === 0) {
    const rows = db.query("SELECT * FROM bookmarks WHERE deleted_at IS NULL ORDER BY created_at DESC LIMIT ?").all(limit) as any[];
    return rows.map(rowToBookmark);
  }

  const allRows = db.query("SELECT * FROM bookmarks WHERE deleted_at IS NULL ORDER BY created_at DESC LIMIT 200").all() as any[];

  const scored = allRows.map(row => {
    const bm = rowToBookmark(row);
    const titleLower = bm.title.toLowerCase();
    const descLower = bm.description.toLowerCase();
    const urlLower = bm.url.toLowerCase();
    const tagsLower = bm.tags.join(" ").toLowerCase();

    let score = 0;

    if (titleLower.includes(q)) score += 50;
    if (descLower.includes(q)) score += 30;
    if (tagsLower.includes(q)) score += 40;
    if (urlLower.includes(q)) score += 15;

    for (const word of words) {
      if (titleLower.includes(word)) score += 15;
      if (descLower.includes(word)) score += 8;
      if (tagsLower.includes(word)) score += 12;
      if (urlLower.includes(word)) score += 5;
    }

    return { bm, score };
  });

  return scored
    .filter(s => s.score > 0)
    .sort((a, b) => b.score - a.score || b.bm.createdAt - a.bm.createdAt)
    .slice(0, limit)
    .map(s => s.bm);
}

/**
 * Liệt kê danh sách Bookmark với phân trang và lọc theo tag
 */
export function listBookmarks(db: Database, limit = 20, offset = 0, tag?: string): { items: Bookmark[]; total: number } {
  ensureColumns(db);
  const cleanTag = tag?.trim().toLowerCase();

  if (cleanTag) {
    const countRow = db.query("SELECT COUNT(*) as count FROM bookmarks WHERE deleted_at IS NULL AND tags LIKE ?").get(`%${cleanTag}%`) as any;
    const rows = db.query(
      "SELECT * FROM bookmarks WHERE deleted_at IS NULL AND tags LIKE ? ORDER BY created_at DESC LIMIT ? OFFSET ?"
    ).all(`%${cleanTag}%`, limit, offset) as any[];

    return {
      items: rows.map(rowToBookmark),
      total: countRow?.count || 0
    };
  }

  const countRow = db.query("SELECT COUNT(*) as count FROM bookmarks WHERE deleted_at IS NULL").get() as any;
  const rows = db.query(
    "SELECT * FROM bookmarks WHERE deleted_at IS NULL ORDER BY created_at DESC LIMIT ? OFFSET ?"
  ).all(limit, offset) as any[];

  return {
    items: rows.map(rowToBookmark),
    total: countRow?.count || 0
  };
}

/**
 * Xóa mềm một Bookmark theo ID hoặc URL (giữ tombstone để đồng bộ)
 */
export function deleteBookmark(db: Database, idOrUrl: string): boolean {
  ensureColumns(db);
  const target = (idOrUrl || "").trim();
  const now = Date.now();
  const res = db
    .query("UPDATE bookmarks SET deleted_at = ?, updated_at = ? WHERE (id = ? OR url = ?) AND deleted_at IS NULL")
    .run(now, now, target, target);
  if (res.changes > 0) {
    notifyDataChanged("sync.bookmarks");
    return true;
  }
  return false;
}

/**
 * Lấy chi tiết Bookmark theo ID hoặc URL
 */
export function getBookmark(db: Database, idOrUrl: string): Bookmark | null {
  ensureColumns(db);
  const target = (idOrUrl || "").trim();
  const row = db.query("SELECT * FROM bookmarks WHERE (id = ? OR url = ?) AND deleted_at IS NULL").get(target, target) as any;
  return row ? rowToBookmark(row) : null;
}

export function listBookmarksForSync(db: Database): Bookmark[] {
  ensureColumns(db);
  const rows = db.query("SELECT * FROM bookmarks ORDER BY updated_at DESC").all() as any[];
  return rows.map(rowToBookmark);
}

export function applySyncedBookmarks(db: Database, items: Bookmark[], ownerUid: string | null): void {
  ensureColumns(db);
  const stmt = db.prepare(`
    INSERT INTO bookmarks (id, url, title, description, tags, owner_uid, created_at, updated_at, deleted_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(url) DO UPDATE SET
      id = excluded.id,
      title = excluded.title,
      description = excluded.description,
      tags = excluded.tags,
      owner_uid = COALESCE(excluded.owner_uid, bookmarks.owner_uid),
      updated_at = excluded.updated_at,
      deleted_at = excluded.deleted_at
  `);
  const tx = db.transaction((rows: Bookmark[]) => {
    for (const b of rows) {
      stmt.run(
        b.id,
        b.url,
        b.title,
        b.description || "",
        JSON.stringify(Array.isArray(b.tags) ? b.tags : []),
        b.ownerUid ?? ownerUid ?? null,
        Number(b.createdAt || b.updatedAt || Date.now()),
        Number(b.updatedAt || Date.now()),
        b.deletedAt ?? null
      );
    }
  });
  tx(items);
}
