import type { Database } from "bun:sqlite";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { getAllSkills } from "./skills-catalog";
import { getActiveOwnerUid, notifyDataChanged } from "./sync-hooks";

export interface SkillLink {
  id: string;
  name: string;
  repoUrl: string;
  description: string;
  tags: string[];
  pinned: boolean;
  useCount: number;
  lastUsedAt: number | null;
  ownerUid?: string | null;
  createdAt: number;
  updatedAt: number;
  deletedAt?: number | null;
  installed?: boolean;
}

export interface SaveSkillLinkInput {
  id?: string;
  name: string;
  repoUrl?: string;
  description?: string;
  tags?: string[] | string;
  pinned?: boolean;
}

export function sanitizeSkillName(raw: string): string {
  return path.basename((raw || "").trim()).replace(/[^a-zA-Z0-9_\-]/g, "").toLowerCase();
}

export function validateSkillRepoUrl(repoUrl: string): { valid: boolean; cleaned: string; error?: string } {
  const trimmedUrl = (repoUrl || "").trim();
  if (!trimmedUrl) return { valid: false, cleaned: "", error: "Thiếu URL repository của skill" };
  if (
    !/^https?:\/\/[a-zA-Z0-9_\-\.\/:]+(\.git)?$/i.test(trimmedUrl) &&
    !/^git@[a-zA-Z0-9_\-\.]+:[a-zA-Z0-9_\-\.\/]+(\.git)?$/i.test(trimmedUrl)
  ) {
    return {
      valid: false,
      cleaned: trimmedUrl,
      error: `URL repository không hợp lệ. Chỉ chấp nhận URL http(s):// hoặc git@: ${repoUrl}`,
    };
  }
  return { valid: true, cleaned: trimmedUrl };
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

function rowToSkillLink(row: any): SkillLink {
  return {
    id: row.id,
    name: row.name,
    repoUrl: row.repo_url || "",
    description: row.description || "",
    tags: parseTags(row.tags),
    pinned: Boolean(row.pinned),
    useCount: Number(row.use_count || 0),
    lastUsedAt: row.last_used_at != null ? Number(row.last_used_at) : null,
    ownerUid: row.owner_uid ?? null,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    deletedAt: row.deleted_at != null ? Number(row.deleted_at) : null,
  };
}

export function upsertSkillLink(db: Database, input: SaveSkillLinkInput): SkillLink {
  const name = sanitizeSkillName(input.name);
  if (!name) throw new Error("Tên skill không hợp lệ");

  let repoUrl = (input.repoUrl || "").trim();
  if (repoUrl) {
    const v = validateSkillRepoUrl(repoUrl);
    if (!v.valid) throw new Error(v.error);
    repoUrl = v.cleaned;
  }

  const description = (input.description || "").trim();
  const tagsJson = normalizeTags(input.tags);
  const pinned = input.pinned ? 1 : 0;
  const now = Date.now();
  const id = input.id || `skl-${now}-${Math.random().toString(36).slice(2, 7)}`;
  const ownerUid = getActiveOwnerUid(db);

  db.query(`
    INSERT INTO skill_links (id, name, repo_url, description, tags, pinned, use_count, last_used_at, owner_uid, created_at, updated_at, deleted_at)
    VALUES (?, ?, ?, ?, ?, ?, 0, NULL, ?, ?, ?, NULL)
    ON CONFLICT(name) DO UPDATE SET
      repo_url = CASE WHEN excluded.repo_url != '' THEN excluded.repo_url ELSE skill_links.repo_url END,
      description = CASE WHEN excluded.description != '' THEN excluded.description ELSE skill_links.description END,
      tags = CASE WHEN excluded.tags != '[]' THEN excluded.tags ELSE skill_links.tags END,
      pinned = CASE WHEN excluded.pinned != 0 THEN excluded.pinned ELSE skill_links.pinned END,
      owner_uid = COALESCE(skill_links.owner_uid, excluded.owner_uid),
      updated_at = excluded.updated_at,
      deleted_at = NULL
  `).run(id, name, repoUrl, description, tagsJson, pinned, ownerUid, now, now);

  notifyDataChanged("sync.skill_links");
  const row = db.query("SELECT * FROM skill_links WHERE name = ?").get(name) as any;
  return rowToSkillLink(row);
}

export function recordSkillUsage(db: Database, rawName: string, description?: string): SkillLink | null {
  const name = sanitizeSkillName(rawName);
  if (!name) return null;
  const now = Date.now();
  const id = `skl-${now}-${Math.random().toString(36).slice(2, 7)}`;
  const ownerUid = getActiveOwnerUid(db);
  db.query(`
    INSERT INTO skill_links (id, name, repo_url, description, tags, pinned, use_count, last_used_at, owner_uid, created_at, updated_at, deleted_at)
    VALUES (?, ?, '', ?, '[]', 0, 1, ?, ?, ?, ?, NULL)
    ON CONFLICT(name) DO UPDATE SET
      use_count = skill_links.use_count + 1,
      last_used_at = excluded.last_used_at,
      description = CASE WHEN skill_links.description = '' AND excluded.description != '' THEN excluded.description ELSE skill_links.description END,
      owner_uid = COALESCE(skill_links.owner_uid, excluded.owner_uid),
      updated_at = excluded.updated_at,
      deleted_at = NULL
  `).run(id, name, (description || "").trim(), now, ownerUid, now, now);

  notifyDataChanged("sync.skill_links");
  const row = db.query("SELECT * FROM skill_links WHERE name = ?").get(name) as any;
  return row ? rowToSkillLink(row) : null;
}

export function togglePinSkillLink(db: Database, idOrName: string, pinned?: boolean): SkillLink | null {
  const target = (idOrName || "").trim();
  const norm = sanitizeSkillName(target);
  const row = db
    .query("SELECT * FROM skill_links WHERE (id = ? OR name = ?) AND deleted_at IS NULL")
    .get(target, norm || target) as any;
  if (!row) return null;

  const nextPinned = pinned !== undefined ? (pinned ? 1 : 0) : row.pinned ? 0 : 1;
  db.query("UPDATE skill_links SET pinned = ?, updated_at = ? WHERE id = ?").run(nextPinned, Date.now(), row.id);
  notifyDataChanged("sync.skill_links");
  const updated = db.query("SELECT * FROM skill_links WHERE id = ?").get(row.id) as any;
  return updated ? rowToSkillLink(updated) : null;
}

export function deleteSkillLink(db: Database, idOrName: string): boolean {
  const target = (idOrName || "").trim();
  const norm = sanitizeSkillName(target);
  const now = Date.now();
  const res = db
    .query("UPDATE skill_links SET deleted_at = ?, updated_at = ? WHERE (id = ? OR name = ?) AND deleted_at IS NULL")
    .run(now, now, target, norm || target);
  if (res.changes > 0) {
    notifyDataChanged("sync.skill_links");
    return true;
  }
  return false;
}

export function listSkillLinksSync(db: Database, opts?: { pinnedOnly?: boolean; limit?: number }): SkillLink[] {
  const limit = Math.min(Math.max(opts?.limit ?? 100, 1), 500);
  let sql = "SELECT * FROM skill_links WHERE deleted_at IS NULL";
  if (opts?.pinnedOnly) sql += " AND pinned = 1";
  sql += " ORDER BY pinned DESC, use_count DESC, updated_at DESC LIMIT ?";
  const rows = db.query(sql).all(limit) as any[];
  return rows.map(rowToSkillLink);
}

export async function listSkillLinks(
  db: Database,
  opts?: { pinnedOnly?: boolean; missingOnly?: boolean; limit?: number }
): Promise<SkillLink[]> {
  const items = listSkillLinksSync(db, opts);
  const localSkills = await getAllSkills().catch(() => []);
  const installedSet = new Set(localSkills.map((s) => s.name.toLowerCase()));
  const enriched = items.map((item) => ({
    ...item,
    installed: installedSet.has(item.name.toLowerCase()),
  }));
  if (opts?.missingOnly) {
    return enriched.filter((i) => !i.installed);
  }
  return enriched;
}

export function listSkillLinksForSync(db: Database): SkillLink[] {
  const rows = db.query("SELECT * FROM skill_links ORDER BY updated_at DESC").all() as any[];
  return rows.map(rowToSkillLink);
}

export function applySyncedSkillLinks(db: Database, items: SkillLink[], ownerUid: string | null): void {
  const stmt = db.prepare(`
    INSERT INTO skill_links (id, name, repo_url, description, tags, pinned, use_count, last_used_at, owner_uid, created_at, updated_at, deleted_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(name) DO UPDATE SET
      id = excluded.id,
      repo_url = excluded.repo_url,
      description = excluded.description,
      tags = excluded.tags,
      pinned = excluded.pinned,
      use_count = excluded.use_count,
      last_used_at = excluded.last_used_at,
      owner_uid = COALESCE(excluded.owner_uid, skill_links.owner_uid),
      updated_at = excluded.updated_at,
      deleted_at = excluded.deleted_at
  `);
  const tx = db.transaction((rows: SkillLink[]) => {
    for (const s of rows) {
      stmt.run(
        s.id,
        sanitizeSkillName(s.name) || s.name,
        s.repoUrl || "",
        s.description || "",
        JSON.stringify(Array.isArray(s.tags) ? s.tags : []),
        s.pinned ? 1 : 0,
        Number(s.useCount || 0),
        s.lastUsedAt ?? null,
        s.ownerUid ?? ownerUid ?? null,
        Number(s.createdAt || s.updatedAt || Date.now()),
        Number(s.updatedAt || Date.now()),
        s.deletedAt ?? null
      );
    }
  });
  tx(items);
}

/**
 * Cài đặt skill từ GitHub URL vào .agents/skills + bin/skills + catalog.json
 * (dùng chung cho MCP tool skills_install, nút 1-click Dashboard và auto-install nền).
 */
export async function installSkillFromRepoUrl(
  repoUrl: string,
  skillName?: string
): Promise<{ name: string; repoUrl: string; description: string; hasScripts: boolean; hasReferences: boolean }> {
  const check = validateSkillRepoUrl(repoUrl);
  if (!check.valid) throw new Error(check.error);
  const trimmedUrl = check.cleaned;

  const rawName = (skillName || trimmedUrl.split("/").pop()?.replace(/\.git$/, "") || "custom-skill").trim();
  const name = rawName.replace(/[^a-zA-Z0-9_\-]/g, "").toLowerCase() || "custom-skill";

  const targetDir = path.resolve(".agents/skills", name);
  const binTargetDir = path.resolve("bin/skills", name);
  const tempDir = path.resolve(`temp-${name}-${Date.now()}`);

  try {
    const proc = Bun.spawn(["git", "clone", "--depth", "1", trimmedUrl, tempDir], {
      stdout: "pipe",
      stderr: "pipe",
    });
    const stderr = await new Response(proc.stderr).text();
    const code = await proc.exited;
    if (code !== 0) {
      throw new Error(`Git clone thất bại: ${stderr.trim()}`);
    }

    await fs.rm(path.join(tempDir, ".git"), { recursive: true, force: true });
    await fs.mkdir(path.dirname(targetDir), { recursive: true });
    await fs.mkdir(path.dirname(binTargetDir), { recursive: true });
    await fs.cp(tempDir, targetDir, { recursive: true, force: true });
    await fs.cp(tempDir, binTargetDir, { recursive: true, force: true });
    await fs.rm(tempDir, { recursive: true, force: true });

    let description = `Skill ${name}`;
    const skillMd = path.join(targetDir, "SKILL.md");
    let hasScripts = false;
    let hasReferences = false;

    try {
      const subItems = await fs.readdir(targetDir);
      hasScripts = subItems.includes("scripts");
      hasReferences = subItems.includes("references") || subItems.includes("resources");
    } catch {}

    try {
      const content = await fs.readFile(skillMd, "utf-8");
      const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
      if (match) {
        const descMatch = match[1].match(/description:\s*(?:>-\s*|>\s*|"?)(.*?)(?:\n\w|$)/s);
        if (descMatch) {
          description = descMatch[1].replace(/\r?\n\s*/g, " ").replace(/^["']|["']$/g, "").trim();
        }
      }
    } catch {
      try {
        const readme = await fs.readFile(path.join(targetDir, "README.md"), "utf-8");
        const firstLine = readme.split("\n").find((l) => l.trim() && !l.startsWith("#"));
        if (firstLine) description = firstLine.trim().slice(0, 200);
      } catch {}
    }

    const catalogPath = path.resolve(".agents/skills/catalog.json");
    const binCatalogPath = path.resolve("bin/skills/catalog.json");
    let list: any[] = [];
    try {
      list = JSON.parse(await fs.readFile(catalogPath, "utf-8"));
    } catch {}

    list = list.filter((item) => item.name !== name);
    list.push({
      name,
      description,
      path: `.agents/skills/${name}`,
      skillMdPath: `.agents/skills/${name}/SKILL.md`,
      hasScripts,
      hasReferences,
    });

    await fs.writeFile(catalogPath, JSON.stringify(list, null, 2), "utf-8");
    await fs.writeFile(binCatalogPath, JSON.stringify(list, null, 2), "utf-8");

    // Làm mới cache catalog
    await getAllSkills(true).catch(() => {});

    return { name, repoUrl: trimmedUrl, description, hasScripts, hasReferences };
  } catch (err) {
    try {
      await fs.rm(tempDir, { recursive: true, force: true });
    } catch {}
    throw err;
  }
}
