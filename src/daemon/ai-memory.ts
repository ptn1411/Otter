import type { Database } from "bun:sqlite";
import { listBookmarks } from "./bookmarks";
import { listCustomCommands } from "./custom-commands";
import { listSkillLinksSync } from "./skill-links";
import { listToolPrefs } from "./tool-prefs";
import { getActiveOwnerUid, notifyDataChanged } from "./sync-hooks";

export type AiMemoryCategory = "preference" | "fact" | "rule" | "project" | "note";

export const AI_MEMORY_CATEGORIES: readonly AiMemoryCategory[] = [
  "preference",
  "fact",
  "rule",
  "project",
  "note",
];

export interface AiMemory {
  id: string;
  category: AiMemoryCategory;
  title: string;
  content: string;
  tags: string[];
  pinned: boolean;
  source: string;
  ownerUid?: string | null;
  createdAt: number;
  updatedAt: number;
  deletedAt?: number | null;
}

export interface SaveAiMemoryInput {
  id?: string;
  category?: AiMemoryCategory | string;
  title: string;
  content: string;
  tags?: string[] | string;
  pinned?: boolean;
  source?: string;
}

function normalizeCategory(cat?: string): AiMemoryCategory {
  const clean = (cat || "note").trim().toLowerCase() as AiMemoryCategory;
  return AI_MEMORY_CATEGORIES.includes(clean) ? clean : "note";
}

function normalizeTags(tags?: string[] | string): string {
  if (!tags) return JSON.stringify([]);
  if (Array.isArray(tags)) {
    return JSON.stringify(Array.from(new Set(tags.map((t) => String(t).trim().toLowerCase()).filter(Boolean))));
  }
  return JSON.stringify(
    Array.from(new Set(tags.split(/[,;\s]+/).map((t) => t.trim().toLowerCase()).filter(Boolean)))
  );
}

function parseTags(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed;
  } catch {}
  return [];
}

function rowToMemory(row: any): AiMemory {
  return {
    id: row.id,
    category: normalizeCategory(row.category),
    title: row.title,
    content: row.content,
    tags: parseTags(row.tags),
    pinned: Boolean(row.pinned),
    source: row.source || "manual",
    ownerUid: row.owner_uid ?? null,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    deletedAt: row.deleted_at != null ? Number(row.deleted_at) : null,
  };
}

export function saveMemory(db: Database, input: SaveAiMemoryInput): AiMemory {
  const title = (input.title || "").trim();
  const content = (input.content || "").trim();
  if (!title) throw new Error("Tiêu đề trí nhớ không được để trống");
  if (!content) throw new Error("Nội dung trí nhớ không được để trống");

  const category = normalizeCategory(input.category);
  const tagsJson = normalizeTags(input.tags);
  const pinned = input.pinned ? 1 : 0;
  const source = (input.source || "manual").trim().slice(0, 64);
  const now = Date.now();
  const id = (input.id || "").trim() || `mem-${now}-${Math.random().toString(36).slice(2, 7)}`;
  const ownerUid = getActiveOwnerUid(db);

  db.query(`
    INSERT INTO ai_memories (id, category, title, content, tags, pinned, source, owner_uid, created_at, updated_at, deleted_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
    ON CONFLICT(id) DO UPDATE SET
      category = excluded.category,
      title = excluded.title,
      content = excluded.content,
      tags = excluded.tags,
      pinned = excluded.pinned,
      source = excluded.source,
      owner_uid = COALESCE(ai_memories.owner_uid, excluded.owner_uid),
      updated_at = excluded.updated_at,
      deleted_at = NULL
  `).run(id, category, title, content, tagsJson, pinned, source, ownerUid, now, now);

  notifyDataChanged("sync.ai_memories");
  const row = db.query("SELECT * FROM ai_memories WHERE id = ?").get(id) as any;
  return rowToMemory(row);
}

export function listMemories(
  db: Database,
  opts?: { category?: string; pinnedOnly?: boolean; limit?: number; offset?: number }
): { items: AiMemory[]; total: number } {
  const limit = Math.min(Math.max(opts?.limit ?? 50, 1), 200);
  const offset = Math.max(opts?.offset ?? 0, 0);
  const conditions = ["deleted_at IS NULL"];
  const params: any[] = [];

  if (opts?.category && opts.category !== "all") {
    conditions.push("category = ?");
    params.push(normalizeCategory(opts.category));
  }
  if (opts?.pinnedOnly) {
    conditions.push("pinned = 1");
  }

  const where = conditions.join(" AND ");
  const countRow = db.query(`SELECT COUNT(*) AS count FROM ai_memories WHERE ${where}`).get(...params) as any;
  const rows = db
    .query(`SELECT * FROM ai_memories WHERE ${where} ORDER BY pinned DESC, updated_at DESC LIMIT ? OFFSET ?`)
    .all(...params, limit, offset) as any[];

  return {
    items: rows.map(rowToMemory),
    total: Number(countRow?.count || 0),
  };
}

export function searchMemories(
  db: Database,
  query: string,
  opts?: { category?: string; limit?: number }
): AiMemory[] {
  const limit = Math.min(Math.max(opts?.limit ?? 15, 1), 100);
  const q = (query || "").trim().toLowerCase();
  const base = listMemories(db, { category: opts?.category, limit: 200 }).items;
  if (!q) return base.slice(0, limit);

  const words = q.split(/\s+/).filter(Boolean);
  const scored = base.map((m) => {
    const titleL = m.title.toLowerCase();
    const contentL = m.content.toLowerCase();
    const tagsL = m.tags.join(" ").toLowerCase();
    let score = 0;

    if (titleL.includes(q)) score += 50;
    if (tagsL.includes(q)) score += 40;
    if (contentL.includes(q)) score += 30;
    if (m.category.includes(q)) score += 15;

    for (const w of words) {
      if (titleL.includes(w)) score += 15;
      if (tagsL.includes(w)) score += 12;
      if (contentL.includes(w)) score += 8;
    }

    if (score > 0 && m.pinned) score += 15;
    return { m, score };
  });

  return scored
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score || b.m.updatedAt - a.m.updatedAt)
    .slice(0, limit)
    .map((s) => s.m);
}

export function getMemory(db: Database, id: string): AiMemory | null {
  const row = db.query("SELECT * FROM ai_memories WHERE id = ? AND deleted_at IS NULL").get(id.trim()) as any;
  return row ? rowToMemory(row) : null;
}

export function togglePinMemory(db: Database, id: string, pinned?: boolean): AiMemory | null {
  const existing = getMemory(db, id);
  if (!existing) return null;
  const nextPinned = pinned !== undefined ? (pinned ? 1 : 0) : existing.pinned ? 0 : 1;
  db.query("UPDATE ai_memories SET pinned = ?, updated_at = ? WHERE id = ?").run(nextPinned, Date.now(), existing.id);
  notifyDataChanged("sync.ai_memories");
  return getMemory(db, existing.id);
}

export function deleteMemory(db: Database, id: string): boolean {
  const now = Date.now();
  const res = db
    .query("UPDATE ai_memories SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL")
    .run(now, now, id.trim());
  if (res.changes > 0) {
    notifyDataChanged("sync.ai_memories");
    return true;
  }
  return false;
}

export function listMemoriesForSync(db: Database): AiMemory[] {
  const rows = db.query("SELECT * FROM ai_memories ORDER BY updated_at DESC").all() as any[];
  return rows.map(rowToMemory);
}

export function applySyncedMemories(db: Database, items: AiMemory[], ownerUid: string | null): void {
  const stmt = db.prepare(`
    INSERT INTO ai_memories (id, category, title, content, tags, pinned, source, owner_uid, created_at, updated_at, deleted_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      category = excluded.category,
      title = excluded.title,
      content = excluded.content,
      tags = excluded.tags,
      pinned = excluded.pinned,
      source = excluded.source,
      owner_uid = COALESCE(excluded.owner_uid, ai_memories.owner_uid),
      updated_at = excluded.updated_at,
      deleted_at = excluded.deleted_at
  `);
  const tx = db.transaction((rows: AiMemory[]) => {
    for (const m of rows) {
      stmt.run(
        m.id,
        normalizeCategory(m.category),
        m.title,
        m.content,
        JSON.stringify(Array.isArray(m.tags) ? m.tags : []),
        m.pinned ? 1 : 0,
        m.source || "manual",
        m.ownerUid ?? ownerUid ?? null,
        Number(m.createdAt || m.updatedAt || Date.now()),
        Number(m.updatedAt || Date.now()),
        m.deletedAt ?? null
      );
    }
  });
  tx(items);
}

export function buildMemoryContextSummary(db: Database) {
  const memories = listMemories(db, { limit: 15 }).items;
  const bookmarks = listBookmarks(db, 10, 0).items;
  const skillLinks = listSkillLinksSync(db, { limit: 10 });
  const toolPrefs = listToolPrefs(db, { limit: 10 });
  const commands = listCustomCommands(db, true).slice(0, 10);

  const lines: string[] = [];
  lines.push("# Ngữ cảnh cá nhân & Trí nhớ AI (Otter)");

  if (memories.length) {
    lines.push("\n## Trí nhớ AI & Quy tắc người dùng");
    for (const m of memories) {
      lines.push(`- ${m.pinned ? "📌 " : ""}[${m.category}] **${m.title}**: ${m.content}`);
    }
  }

  if (skillLinks.length) {
    lines.push("\n## Skill hay dùng & đã lưu");
    for (const s of skillLinks) {
      lines.push(
        `- ${s.pinned ? "📌 " : ""}**${s.name}** (dùng ${s.useCount} lần)${s.repoUrl ? ` — ${s.repoUrl}` : ""}${s.description ? `: ${s.description}` : ""}`
      );
    }
  }

  if (toolPrefs.length) {
    lines.push("\n## Tool ưu tiên / hay dùng");
    for (const t of toolPrefs) {
      lines.push(`- ${t.pinned ? "📌 " : ""}\`${t.toolName}\` (${t.server}, dùng ${t.useCount} lần)`);
    }
  }

  if (commands.length) {
    lines.push("\n## Câu lệnh slash đã ghim");
    for (const c of commands) {
      lines.push(`- ${c.icon} \`${c.slash}\` — ${c.title}${c.description ? `: ${c.description}` : ""}`);
    }
  }

  if (bookmarks.length) {
    lines.push("\n## Bookmarks gần đây");
    for (const b of bookmarks) {
      lines.push(`- [${b.title}](${b.url})${b.tags.length ? ` (#${b.tags.join(", #")})` : ""}`);
    }
  }

  return {
    memories,
    bookmarks,
    skillLinks,
    toolPrefs,
    commands,
    markdown: lines.join("\n"),
  };
}
