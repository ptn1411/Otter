/**
 * Client Account Cloud cho Otter Daemon / Dashboard local.
 * Sync tự động trí nhớ AI, bookmarks, skill links, tool prefs, custom commands,
 * config (tool-groups / mcp), backup mã hóa passphrase, audit & revoke thiết bị.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import * as crypto from "node:crypto";
import * as os from "node:os";
import type { Database } from "bun:sqlite";
import { getDatabase, getOtterDir } from "./db";
import { getTelemetryUser, setTelemetryUser } from "./telemetry";
import { generateSupportCode } from "./license/support-code";
import { loadToolGroupConfig, reapplyGroupStateToLiveSessions, resetToolGroupConfig } from "./tool-groups";
import { loadMcpConfig, saveMcpConfig } from "./mcp-gateway";
import { listBookmarks, listBookmarksForSync, applySyncedBookmarks, type Bookmark } from "./bookmarks";
import { listCustomCommands, listCustomCommandsForSync, applySyncedCommands, normalizeSlash, type CustomCommand } from "./custom-commands";
import { listMemoriesForSync, applySyncedMemories, type AiMemory } from "./ai-memory";
import {
  listSkillLinks,
  listSkillLinksForSync,
  applySyncedSkillLinks,
  installSkillFromRepoUrl,
  sanitizeSkillName,
  type SkillLink,
} from "./skill-links";
import { listToolPrefsForSync, applySyncedToolPrefs, type ToolPref } from "./tool-prefs";
import { withoutAutoSync } from "./sync-hooks";
import { getFullPlaybookOverview, updatePlaybookStepInDb, updateIntentInDb, updateCommentTemplatesInDb } from "./fb-sales";

const LICENSE_API = (
  process.env.OTTER_TELEMETRY_URL ||
  process.env.OTTER_LICENSE_URL ||
  "https://license.gpt.io.vn"
).replace(/\/+$/, "");

export type CloudKind =
  | "sync.ai_memories"
  | "sync.bookmarks"
  | "sync.skill_links"
  | "sync.commands"
  | "sync.tool_prefs"
  | "config.tool_groups"
  | "config.mcp"
  | "backup.bookmarks"
  | "backup.commands"
  | "backup.fb_playbook"
  | "meta.updates_seen";

export type CloudFetchFn = (
  pathname: string,
  opts?: { method?: string; body?: any; idToken?: string }
) => Promise<any>;

let customCloudFetchForTests: CloudFetchFn | null = null;

export function setCloudFetchForTests(fn: CloudFetchFn | null): void {
  customCloudFetchForTests = fn;
}

function idTokenPath(): string {
  return path.join(getOtterDir(), "firebase-id-token.txt");
}

/** Dashboard ghi ID token ngắn hạn để daemon sync (không phải refresh token). */
export function setLocalFirebaseIdToken(token: string | null): void {
  const p = idTokenPath();
  try {
    if (!token) {
      if (fs.existsSync(p)) fs.rmSync(p, { force: true });
      return;
    }
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, token, { encoding: "utf-8", mode: 0o600 });
  } catch {}
}

export function getLocalFirebaseIdToken(): string | null {
  try {
    const t = fs.readFileSync(idTokenPath(), "utf-8").trim();
    return t || null;
  } catch {
    return null;
  }
}

export function decodeFirebaseUidFromJwt(idToken: string | null): string | null {
  if (!idToken) return null;
  try {
    const parts = idToken.split(".");
    if (parts.length < 2) return null;
    const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    const json = JSON.parse(Buffer.from(padded, "base64").toString("utf8"));
    const uid = json?.user_id || json?.sub || json?.uid;
    return typeof uid === "string" && uid.trim() ? uid.trim() : null;
  } catch {
    return null;
  }
}

async function accountFetch(pathname: string, opts: { method?: string; body?: any; idToken?: string } = {}) {
  if (customCloudFetchForTests) {
    return await customCloudFetchForTests(pathname, opts);
  }
  const idToken = opts.idToken || getLocalFirebaseIdToken();
  if (!idToken) throw new Error("Chưa đăng nhập Firebase (thiếu ID token)");
  const res = await fetch(`${LICENSE_API}${pathname}`, {
    method: opts.method || "GET",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    signal: AbortSignal.timeout(15000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data?.ok === false) {
    throw new Error(data?.error || `HTTP ${res.status}`);
  }
  return data;
}

// ---------- Sync metadata helpers ----------

export function getSyncMeta(db: Database, key: string): string | null {
  try {
    const row = db.query("SELECT value FROM account_sync_meta WHERE key = ?").get(key) as { value?: string } | null;
    return row?.value ?? null;
  } catch {
    return null;
  }
}

export function setSyncMeta(db: Database, key: string, value: string): void {
  db.run(
    `INSERT INTO account_sync_meta (key, value, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    [key, value, Date.now()]
  );
}

export function clearSyncMeta(db: Database, key: string): void {
  try {
    db.run("DELETE FROM account_sync_meta WHERE key = ?", [key]);
  } catch {}
}

export function getAutoInstallSkills(db: Database = getDatabase()): boolean {
  return getSyncMeta(db, "auto_install_skills") === "1";
}

export function setAutoInstallSkills(db: Database, enabled: boolean): void {
  setSyncMeta(db, "auto_install_skills", enabled ? "1" : "0");
}

// ---------- Encryption (AES-256-GCM, passphrase local) ----------

export function deriveBackupKey(passphrase: string, salt: Buffer): Buffer {
  return crypto.pbkdf2Sync(passphrase, salt, 120_000, 32, "sha256");
}

export function encryptPayload(plaintext: string, passphrase: string): string {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = deriveBackupKey(passphrase, salt);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([Buffer.from("OTB1"), salt, iv, tag, enc]).toString("base64");
}

export function decryptPayload(blobB64: string, passphrase: string): string {
  const buf = Buffer.from(blobB64, "base64");
  if (buf.length < 4 + 16 + 12 + 16 || buf.subarray(0, 4).toString() !== "OTB1") {
    throw new Error("Định dạng backup không hợp lệ");
  }
  const salt = buf.subarray(4, 20);
  const iv = buf.subarray(20, 32);
  const tag = buf.subarray(32, 48);
  const data = buf.subarray(48);
  const key = deriveBackupKey(passphrase, salt);
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}

// ---------- Local audit ----------

export function ensureLocalAuditTable(): void {
  const db = getDatabase();
  db.run(`
    CREATE TABLE IF NOT EXISTS account_audit_logs (
      id TEXT PRIMARY KEY,
      action TEXT NOT NULL,
      detail TEXT,
      synced INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_account_audit_synced ON account_audit_logs(synced, created_at);
  `);
}

export function recordLocalAudit(action: string, detail?: Record<string, unknown> | string): string {
  ensureLocalAuditTable();
  const id = crypto.randomUUID();
  const db = getDatabase();
  db.run(`INSERT INTO account_audit_logs (id, action, detail, synced, created_at) VALUES (?, ?, ?, 0, ?)`, [
    id,
    action.slice(0, 120),
    typeof detail === "string" ? detail.slice(0, 4000) : JSON.stringify(detail || {}).slice(0, 4000),
    Date.now(),
  ]);
  return id;
}

export async function flushAuditToCloud(): Promise<number> {
  ensureLocalAuditTable();
  const db = getDatabase();
  const rows = db
    .query(`SELECT id, action, detail, created_at FROM account_audit_logs WHERE synced = 0 ORDER BY created_at ASC LIMIT 100`)
    .all() as any[];
  if (!rows.length) return 0;
  const user = getTelemetryUser();
  if (!user?.uid || !getLocalFirebaseIdToken()) return 0;
  const events = rows.map((r) => ({
    id: r.id,
    client_id: generateSupportCode(),
    action: r.action,
    detail: r.detail,
    created_at: new Date(Number(r.created_at)).toISOString(),
  }));
  await accountFetch("/api/account/audit", { method: "POST", body: { events } });
  const ids = rows.map((r) => r.id);
  for (const id of ids) {
    db.run(`UPDATE account_audit_logs SET synced = 1 WHERE id = ?`, [id]);
  }
  return ids.length;
}

// ---------- Smart Merge Engine ----------

export interface MergeableItem {
  id?: string;
  updatedAt: number;
  deletedAt?: number | null;
}

export function mergeSyncedCollections<T extends MergeableItem>(
  local: T[],
  remote: T[],
  getNaturalKey: (item: T) => string,
  mergeActiveExtra?: (winner: T, loser: T) => T
): { merged: T[]; localChanged: boolean; remoteChanged: boolean } {
  const byKey = new Map<string, T>();
  const keyById = new Map<string, string>();
  let localChanged = false;
  let remoteChanged = false;

  for (const item of local) {
    const key = getNaturalKey(item);
    byKey.set(key, item);
    if (item.id) keyById.set(item.id, key);
  }

  const matchedLocalKeys = new Set<string>();

  for (const rem of remote) {
    const natKey = getNaturalKey(rem);
    const existingKey = byKey.has(natKey) ? natKey : (rem.id ? keyById.get(rem.id) : undefined);
    const loc = existingKey ? byKey.get(existingKey) : undefined;

    if (!loc) {
      byKey.set(natKey, rem);
      if (rem.id) keyById.set(rem.id, natKey);
      localChanged = true;
      continue;
    }

    matchedLocalKeys.add(existingKey!);
    const locTs = Number(loc.updatedAt || 0);
    const remTs = Number(rem.updatedAt || 0);

    if (remTs > locTs) {
      let winner: T = { ...rem };
      if (!rem.deletedAt && !loc.deletedAt && mergeActiveExtra) {
        winner = mergeActiveExtra(winner, loc);
        if (JSON.stringify(winner) !== JSON.stringify(rem)) remoteChanged = true;
      }
      byKey.set(existingKey!, winner);
      localChanged = true;
    } else if (locTs > remTs) {
      let winner: T = { ...loc };
      if (!loc.deletedAt && !rem.deletedAt && mergeActiveExtra) {
        winner = mergeActiveExtra(winner, rem);
        if (JSON.stringify(winner) !== JSON.stringify(loc)) localChanged = true;
      }
      byKey.set(existingKey!, winner);
      remoteChanged = true;
    } else {
      // Cùng timestamp: tombstone thắng nếu một bên đã xóa; nếu đều sống thì gộp extra
      if (rem.deletedAt && !loc.deletedAt) {
        byKey.set(existingKey!, { ...rem });
        localChanged = true;
      } else if (loc.deletedAt && !rem.deletedAt) {
        remoteChanged = true;
      } else if (!loc.deletedAt && !rem.deletedAt && mergeActiveExtra) {
        const combined = mergeActiveExtra({ ...loc }, rem);
        if (JSON.stringify(combined) !== JSON.stringify(loc)) {
          byKey.set(existingKey!, combined);
          localChanged = true;
        }
        if (JSON.stringify(combined) !== JSON.stringify(rem)) {
          remoteChanged = true;
        }
      }
    }
  }

  for (const key of byKey.keys()) {
    if (!matchedLocalKeys.has(key) && local.some((i) => getNaturalKey(i) === key)) {
      remoteChanged = true;
    }
  }

  return {
    merged: Array.from(byKey.values()),
    localChanged,
    remoteChanged,
  };
}

// ---------- Redaction helpers ----------

export function redactMcpConfig(mcp: any): any {
  const safe = JSON.parse(JSON.stringify(mcp || { mcpServers: {} }));
  if (safe?.mcpServers && typeof safe.mcpServers === "object") {
    for (const key of Object.keys(safe.mcpServers)) {
      const s = safe.mcpServers[key];
      if (!s || typeof s !== "object") continue;
      if (s.env && typeof s.env === "object") {
        for (const ek of Object.keys(s.env)) {
          if (s.env[ek]) s.env[ek] = "${REDACTED}";
        }
      }
      if (s.headers && typeof s.headers === "object") {
        for (const hk of Object.keys(s.headers)) {
          if (/auth|token|key|secret|pass/i.test(hk) && s.headers[hk]) {
            s.headers[hk] = "${REDACTED}";
          }
        }
      }
    }
  }
  return safe;
}

function mergeMcpSecretsWithLocal(remoteData: any, localData: any): any {
  const merged = JSON.parse(JSON.stringify(remoteData || { mcpServers: {} }));
  if (merged?.mcpServers && localData?.mcpServers) {
    for (const [k, remote] of Object.entries<any>(merged.mcpServers)) {
      const loc = localData.mcpServers[k];
      if (remote?.env && loc?.env) {
        for (const ek of Object.keys(remote.env)) {
          if (remote.env[ek] === "${REDACTED}" && loc.env[ek]) remote.env[ek] = loc.env[ek];
        }
      }
      if (remote?.headers && loc?.headers) {
        for (const hk of Object.keys(remote.headers)) {
          if (remote.headers[hk] === "${REDACTED}" && loc.headers[hk]) remote.headers[hk] = loc.headers[hk];
        }
      }
    }
  }
  return merged;
}

// ---------- Config sync ----------

export async function pushConfigToCloud(): Promise<{ pushed: string[] }> {
  const pushed: string[] = [];
  const disabled = [...loadToolGroupConfig()];
  await accountFetch("/api/account/blob", {
    method: "POST",
    body: {
      kind: "config.tool_groups",
      payload: JSON.stringify({ disabledGroups: disabled }),
      encrypted: false,
    },
  });
  pushed.push("config.tool_groups");

  const mcp = await loadMcpConfig();
  const safe = redactMcpConfig(mcp);
  await accountFetch("/api/account/blob", {
    method: "POST",
    body: { kind: "config.mcp", payload: JSON.stringify(safe), encrypted: false },
  });
  pushed.push("config.mcp");
  recordLocalAudit("cloud.config.push", { kinds: pushed });
  return { pushed };
}

export async function pullConfigFromCloud(): Promise<{ pulled: string[]; applied: string[] }> {
  const pulled: string[] = [];
  const applied: string[] = [];

  await withoutAutoSync(async () => {
    const tg = await accountFetch(`/api/account/blob?kind=${encodeURIComponent("config.tool_groups")}`);
    if (tg.blob?.payload) {
      pulled.push("config.tool_groups");
      const data = JSON.parse(tg.blob.payload);
      const p = path.join(getOtterDir(), "tool-groups.json");
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, JSON.stringify({ disabledGroups: data.disabledGroups || [] }, null, 2), "utf-8");
      resetToolGroupConfig();
      reapplyGroupStateToLiveSessions();
      applied.push("config.tool_groups");
    }

    const mcp = await accountFetch(`/api/account/blob?kind=${encodeURIComponent("config.mcp")}`);
    if (mcp.blob?.payload) {
      pulled.push("config.mcp");
      const data = JSON.parse(mcp.blob.payload);
      const local = await loadMcpConfig();
      const merged = mergeMcpSecretsWithLocal(data, local);
      await saveMcpConfig(merged);
      applied.push("config.mcp");
    }
  });

  recordLocalAudit("cloud.config.pull", { pulled, applied });
  return { pulled, applied };
}

// ---------- Full Auto-Sync (Memories, Bookmarks, Skill Links, Commands, Tools) ----------

function getLocalSyncedCounts(db: Database) {
  const count = (table: string) => {
    try {
      const row = db.query(`SELECT COUNT(*) AS c FROM ${table} WHERE deleted_at IS NULL`).get() as { c?: number } | null;
      return Number(row?.c || 0);
    } catch {
      return 0;
    }
  };
  return {
    memories: count("ai_memories"),
    bookmarks: count("bookmarks"),
    skillLinks: count("skill_links"),
    commands: count("custom_commands"),
    toolPrefs: count("tool_usage_prefs"),
  };
}

function clearLocalSyncedTables(db: Database): void {
  db.run("DELETE FROM ai_memories");
  db.run("DELETE FROM bookmarks");
  db.run("DELETE FROM skill_links");
  db.run("DELETE FROM custom_commands");
  db.run("DELETE FROM tool_usage_prefs");
}

function claimLocalRowsOwner(db: Database, uid: string): void {
  db.run("UPDATE ai_memories SET owner_uid = ?", [uid]);
  db.run("UPDATE bookmarks SET owner_uid = ?", [uid]);
  db.run("UPDATE skill_links SET owner_uid = ?", [uid]);
  db.run("UPDATE custom_commands SET owner_uid = ?", [uid]);
  db.run("UPDATE tool_usage_prefs SET owner_uid = ?", [uid]);
}

function parseRemoteItems<T>(blob: { payload?: string } | undefined, key: string): T[] {
  if (!blob?.payload) return [];
  try {
    const parsed = JSON.parse(blob.payload);
    if (Array.isArray(parsed?.[key])) return parsed[key];
    if (Array.isArray(parsed)) return parsed;
  } catch {}
  return [];
}

export interface SyncAllResult {
  ok: boolean;
  needsAccountSwitchDecision?: boolean;
  previousUid?: string;
  currentUid?: string;
  counts?: ReturnType<typeof getLocalSyncedCounts>;
  pulled?: string[];
  pushed?: string[];
  firestoreMirrored?: boolean;
  autoInstalledSkills?: string[];
  error?: string;
}

let inFlightSync: Promise<SyncAllResult> | null = null;

export async function syncAllWithCloud(opts?: {
  strategy?: "merge" | "pull_replace";
  trigger?: string;
  db?: Database;
  idToken?: string;
}): Promise<SyncAllResult> {
  if (inFlightSync && !opts?.strategy) {
    return await inFlightSync;
  }

  const run = async (): Promise<SyncAllResult> => {
    const db = opts?.db || getDatabase();
    const idToken = opts?.idToken || getLocalFirebaseIdToken();
    if (!idToken && !customCloudFetchForTests) {
      return { ok: false, error: "Chưa đăng nhập Firebase" };
    }

    const currentUid = getTelemetryUser()?.uid || decodeFirebaseUidFromJwt(idToken);
    if (!currentUid) {
      return { ok: false, error: "Không xác định được Firebase UID" };
    }

    const lastSyncedUid = getSyncMeta(db, "last_synced_uid");
    const counts = getLocalSyncedCounts(db);
    const hasAnyLocalData =
      counts.memories + counts.bookmarks + counts.skillLinks + counts.commands + counts.toolPrefs > 0;

    // Bảo vệ khi đổi tài khoản Firebase trên cùng máy
    if (lastSyncedUid && lastSyncedUid !== currentUid && hasAnyLocalData && !opts?.strategy) {
      setSyncMeta(db, "pending_account_switch_uid", currentUid);
      return {
        ok: false,
        needsAccountSwitchDecision: true,
        previousUid: lastSyncedUid,
        currentUid,
        counts,
      };
    }

    if (opts?.strategy === "pull_replace") {
      clearLocalSyncedTables(db);
      clearSyncMeta(db, "pending_account_switch_uid");
      setSyncMeta(db, "last_synced_uid", currentUid);
    } else if (opts?.strategy === "merge") {
      claimLocalRowsOwner(db, currentUid);
      clearSyncMeta(db, "pending_account_switch_uid");
      setSyncMeta(db, "last_synced_uid", currentUid);
    } else {
      clearSyncMeta(db, "pending_account_switch_uid");
    }

    try {
      const bundleRes = await accountFetch("/api/account/sync/bundle", { idToken: idToken || undefined });
      const remoteBlobs = (bundleRes?.blobs || {}) as Record<
        string,
        { payload: string; encrypted?: boolean; updated_at: string }
      >;

      const pulled: string[] = [];
      const blobsToPush: Array<{ kind: string; payload: string; encrypted: boolean }> = [];

      await withoutAutoSync(async () => {
        // 1. AI Memories
        {
          const local = listMemoriesForSync(db);
          const remote = parseRemoteItems<AiMemory>(remoteBlobs["sync.ai_memories"], "items");
          const res = mergeSyncedCollections(local, remote, (m) => m.id);
          if (res.localChanged) {
            applySyncedMemories(db, res.merged, currentUid);
            pulled.push("sync.ai_memories");
          }
          if (res.remoteChanged || (!remoteBlobs["sync.ai_memories"] && res.merged.length > 0)) {
            blobsToPush.push({
              kind: "sync.ai_memories",
              payload: JSON.stringify({ version: 1, items: res.merged }),
              encrypted: false,
            });
          }
        }

        // 2. Bookmarks
        {
          const local = listBookmarksForSync(db);
          const remote = parseRemoteItems<Bookmark>(remoteBlobs["sync.bookmarks"], "items");
          const res = mergeSyncedCollections(local, remote, (b) => b.url.trim().toLowerCase());
          if (res.localChanged) {
            applySyncedBookmarks(db, res.merged, currentUid);
            pulled.push("sync.bookmarks");
          }
          if (res.remoteChanged || (!remoteBlobs["sync.bookmarks"] && res.merged.length > 0)) {
            blobsToPush.push({
              kind: "sync.bookmarks",
              payload: JSON.stringify({ version: 1, items: res.merged }),
              encrypted: false,
            });
          }
        }

        // 3. Skill Links
        {
          const local = listSkillLinksForSync(db);
          const remote = parseRemoteItems<SkillLink>(remoteBlobs["sync.skill_links"], "items");
          const res = mergeSyncedCollections(
            local,
            remote,
            (s) => sanitizeSkillName(s.name) || s.name.toLowerCase(),
            (winner, loser) => ({
              ...winner,
              useCount: Math.max(Number(winner.useCount || 0), Number(loser.useCount || 0)),
              repoUrl: winner.repoUrl || loser.repoUrl || "",
              lastUsedAt: Math.max(Number(winner.lastUsedAt || 0), Number(loser.lastUsedAt || 0)) || null,
            })
          );
          if (res.localChanged) {
            applySyncedSkillLinks(db, res.merged, currentUid);
            pulled.push("sync.skill_links");
          }
          if (res.remoteChanged || (!remoteBlobs["sync.skill_links"] && res.merged.length > 0)) {
            blobsToPush.push({
              kind: "sync.skill_links",
              payload: JSON.stringify({ version: 1, items: res.merged }),
              encrypted: false,
            });
          }
        }

        // 4. Custom Slash Commands
        {
          const local = listCustomCommandsForSync(db);
          const remote = parseRemoteItems<CustomCommand>(remoteBlobs["sync.commands"], "items");
          const res = mergeSyncedCollections(
            local,
            remote,
            (c) => normalizeSlash(c.slash),
            (winner, loser) => ({
              ...winner,
              usageCount: Math.max(Number(winner.usageCount || 0), Number(loser.usageCount || 0)),
            })
          );
          if (res.localChanged) {
            applySyncedCommands(db, res.merged, currentUid);
            pulled.push("sync.commands");
          }
          if (res.remoteChanged || (!remoteBlobs["sync.commands"] && res.merged.length > 0)) {
            blobsToPush.push({
              kind: "sync.commands",
              payload: JSON.stringify({ version: 1, items: res.merged }),
              encrypted: false,
            });
          }
        }

        // 5. Tool Prefs (pinned + usage count)
        {
          const local = listToolPrefsForSync(db);
          const remote = parseRemoteItems<ToolPref>(remoteBlobs["sync.tool_prefs"], "items");
          const res = mergeSyncedCollections(
            local,
            remote,
            (t) => t.toolName.trim().toLowerCase(),
            (winner, loser) => ({
              ...winner,
              useCount: Math.max(Number(winner.useCount || 0), Number(loser.useCount || 0)),
              lastUsedAt: Math.max(Number(winner.lastUsedAt || 0), Number(loser.lastUsedAt || 0)) || null,
            })
          );
          if (res.localChanged) {
            applySyncedToolPrefs(db, res.merged, currentUid);
            pulled.push("sync.tool_prefs");
          }
          if (res.remoteChanged || (!remoteBlobs["sync.tool_prefs"] && res.merged.length > 0)) {
            blobsToPush.push({
              kind: "sync.tool_prefs",
              payload: JSON.stringify({ version: 1, items: res.merged }),
              encrypted: false,
            });
          }
        }

        // 6. Config: Tool Groups
        const tgBlob = remoteBlobs["config.tool_groups"];
        const localDisabled = [...loadToolGroupConfig()];
        if (tgBlob?.payload) {
          const remoteTs = Date.parse(tgBlob.updated_at || "") || 0;
          const lastPulledTgTs = Number(getSyncMeta(db, "tg_remote_ts") || 0);
          const localDirtyTg = getSyncMeta(db, "dirty:config.tool_groups") === "1";
          if (opts?.strategy === "pull_replace" || (!localDirtyTg && remoteTs > lastPulledTgTs)) {
            const parsed = JSON.parse(tgBlob.payload);
            const p = path.join(getOtterDir(), "tool-groups.json");
            fs.mkdirSync(path.dirname(p), { recursive: true });
            fs.writeFileSync(p, JSON.stringify({ disabledGroups: parsed.disabledGroups || [] }, null, 2), "utf-8");
            resetToolGroupConfig();
            reapplyGroupStateToLiveSessions();
            setSyncMeta(db, "tg_remote_ts", String(remoteTs));
            pulled.push("config.tool_groups");
          } else if (localDirtyTg) {
            blobsToPush.push({
              kind: "config.tool_groups",
              payload: JSON.stringify({ disabledGroups: localDisabled }),
              encrypted: false,
            });
          }
        } else if (localDisabled.length > 0) {
          blobsToPush.push({
            kind: "config.tool_groups",
            payload: JSON.stringify({ disabledGroups: localDisabled }),
            encrypted: false,
          });
        }

        // 7. Config: MCP Servers (che secret trước khi đẩy, giữ secret local khi kéo)
        const mcpBlob = remoteBlobs["config.mcp"];
        const localMcp = await loadMcpConfig().catch(() => ({ mcpServers: {} }));
        const hasLocalServers = Boolean(localMcp?.mcpServers && Object.keys(localMcp.mcpServers).length > 0);
        if (mcpBlob?.payload) {
          const remoteTs = Date.parse(mcpBlob.updated_at || "") || 0;
          const lastPulledMcpTs = Number(getSyncMeta(db, "mcp_remote_ts") || 0);
          const localDirtyMcp = getSyncMeta(db, "dirty:config.mcp") === "1";
          if (opts?.strategy === "pull_replace" || (!localDirtyMcp && remoteTs > lastPulledMcpTs)) {
            const parsed = JSON.parse(mcpBlob.payload);
            const mergedMcp = mergeMcpSecretsWithLocal(parsed, localMcp);
            await saveMcpConfig(mergedMcp);
            setSyncMeta(db, "mcp_remote_ts", String(remoteTs));
            pulled.push("config.mcp");
          } else if (localDirtyMcp) {
            blobsToPush.push({
              kind: "config.mcp",
              payload: JSON.stringify(redactMcpConfig(localMcp)),
              encrypted: false,
            });
          }
        } else if (hasLocalServers) {
          blobsToPush.push({
            kind: "config.mcp",
            payload: JSON.stringify(redactMcpConfig(localMcp)),
            encrypted: false,
          });
        }
      });

      const pushed: string[] = [];
      let firestoreMirrored = false;

      if (blobsToPush.length > 0) {
        const pushRes = await accountFetch("/api/account/sync/bundle", {
          method: "POST",
          idToken: idToken || undefined,
          body: { blobs: blobsToPush },
        });
        firestoreMirrored = Boolean(pushRes?.firestoreMirrored);
        for (const b of blobsToPush) {
          pushed.push(b.kind);
          clearSyncMeta(db, `dirty:${b.kind}`);
        }
      }

      setSyncMeta(db, "last_synced_uid", currentUid);
      setSyncMeta(db, "last_sync_at", new Date().toISOString());
      setSyncMeta(db, "last_sync_error", "");
      if (firestoreMirrored) setSyncMeta(db, "last_firestore_mirrored", "1");

      // Nếu bật tự động cài nền skill thiếu
      const autoInstalledSkills: string[] = [];
      if (getAutoInstallSkills(db) && process.env.OTTER_DISABLE_AUTO_SYNC !== "1" && !customCloudFetchForTests) {
        const missing = (await listSkillLinks(db, { missingOnly: true }))
          .filter((s) => Boolean(s.repoUrl))
          .slice(0, 5);
        if (missing.length > 0) {
          void (async () => {
            for (const s of missing) {
              try {
                await installSkillFromRepoUrl(s.repoUrl, s.name);
                recordLocalAudit("skill.auto_install", { name: s.name, repoUrl: s.repoUrl });
              } catch (err: any) {
                recordLocalAudit("skill.auto_install_failed", { name: s.name, error: err?.message });
              }
            }
          })();
          for (const s of missing) autoInstalledSkills.push(s.name);
        }
      }

      if (pulled.length > 0 || pushed.length > 0) {
        recordLocalAudit("cloud.sync.auto", { trigger: opts?.trigger || "manual", pulled, pushed, firestoreMirrored });
      }

      return {
        ok: true,
        currentUid,
        counts: getLocalSyncedCounts(db),
        pulled,
        pushed,
        firestoreMirrored,
        autoInstalledSkills,
      };
    } catch (err: any) {
      const msg = err?.message || "Đồng bộ thất bại";
      setSyncMeta(db, "last_sync_error", msg);
      return { ok: false, error: msg };
    }
  };

  if (opts?.strategy) {
    return await run();
  }

  inFlightSync = run().finally(() => {
    inFlightSync = null;
  });
  return await inFlightSync;
}

// ---------- Debounced Auto-Sync Scheduler ----------

let autoSyncTimer: ReturnType<typeof setTimeout> | null = null;
let periodicTimer: ReturnType<typeof setInterval> | null = null;

export function scheduleAutoSync(changedKind?: string, delayMs = 4000): void {
  if (process.env.OTTER_DISABLE_AUTO_SYNC === "1") return;
  try {
    const db = getDatabase();
    if (changedKind) {
      setSyncMeta(db, `dirty:${changedKind}`, "1");
    }
    if (!getLocalFirebaseIdToken()) return;
    if (getSyncMeta(db, "pending_account_switch_uid")) return;
  } catch {
    return;
  }

  if (autoSyncTimer) clearTimeout(autoSyncTimer);
  autoSyncTimer = setTimeout(() => {
    autoSyncTimer = null;
    void syncAllWithCloud({ trigger: `auto:${changedKind || "change"}` }).catch(() => {});
  }, delayMs);
}

export function startPeriodicAccountSync(intervalMs = 5 * 60 * 1000): void {
  if (periodicTimer || process.env.OTTER_DISABLE_AUTO_SYNC === "1") return;
  periodicTimer = setInterval(() => {
    if (!getLocalFirebaseIdToken()) return;
    const db = getDatabase();
    if (getSyncMeta(db, "pending_account_switch_uid")) return;
    void syncAllWithCloud({ trigger: "periodic" }).catch(() => {});
  }, intervalMs);
}

export async function getAccountSyncStatus(db: Database = getDatabase()) {
  const counts = getLocalSyncedCounts(db);
  let missingSkills = 0;
  try {
    const links = await listSkillLinks(db, { missingOnly: true });
    missingSkills = links.length;
  } catch {}
  const pendingUid = getSyncMeta(db, "pending_account_switch_uid");
  const lastSyncedUid = getSyncMeta(db, "last_synced_uid");
  return {
    hasIdToken: Boolean(getLocalFirebaseIdToken()),
    lastSyncAt: getSyncMeta(db, "last_sync_at"),
    lastSyncedUid,
    lastError: getSyncMeta(db, "last_sync_error") || null,
    firestoreMirrored: getSyncMeta(db, "last_firestore_mirrored") === "1",
    autoInstallSkills: getAutoInstallSkills(db),
    pendingAccountSwitch: pendingUid
      ? { previousUid: lastSyncedUid, nextUid: pendingUid }
      : null,
    counts: {
      ...counts,
      missingSkills,
    },
  };
}

// ---------- Encrypted backups ----------

export async function pushEncryptedBackup(kind: CloudKind, passphrase: string): Promise<void> {
  const db = getDatabase();
  let plaintext: string;
  if (kind === "backup.bookmarks") {
    plaintext = JSON.stringify({ bookmarks: listBookmarks(db, 500).items });
  } else if (kind === "backup.commands") {
    plaintext = JSON.stringify({ commands: listCustomCommands(db) });
  } else if (kind === "backup.fb_playbook") {
    plaintext = JSON.stringify(getFullPlaybookOverview(db));
  } else {
    throw new Error("kind backup không hỗ trợ");
  }
  const payload = encryptPayload(plaintext, passphrase);
  await accountFetch("/api/account/blob", {
    method: "POST",
    body: { kind, payload, encrypted: true },
  });
  recordLocalAudit("cloud.backup.push", { kind });
}

export async function pullEncryptedBackup(kind: CloudKind, passphrase: string): Promise<{ restored: number }> {
  const res = await accountFetch(`/api/account/blob?kind=${encodeURIComponent(kind)}`);
  if (!res.blob?.payload) throw new Error("Chưa có backup trên cloud");
  if (!res.blob.encrypted) throw new Error("Backup không được mã hóa");
  const raw = decryptPayload(res.blob.payload, passphrase);
  const data = JSON.parse(raw);
  const db = getDatabase();
  let restored = 0;

  await withoutAutoSync(async () => {
    if (kind === "backup.bookmarks" && Array.isArray(data.bookmarks)) {
      const { saveBookmark } = await import("./bookmarks");
      for (const b of data.bookmarks) {
        saveBookmark(db, {
          url: b.url,
          title: b.title,
          description: b.description,
          tags: b.tags,
        });
        restored++;
      }
    } else if (kind === "backup.commands" && Array.isArray(data.commands)) {
      const { saveCustomCommand } = await import("./custom-commands");
      for (const c of data.commands) {
        saveCustomCommand(db, {
          id: c.id,
          slash: c.slash,
          icon: c.icon,
          category: c.category,
          title: c.title,
          description: c.description,
          promptTemplate: c.promptTemplate,
          isPinned: c.isPinned,
        });
        restored++;
      }
    } else if (kind === "backup.fb_playbook") {
      if (Array.isArray(data.stages)) {
        for (const s of data.stages) {
          updatePlaybookStepInDb(db, {
            stage: s.stage,
            name: s.name,
            goal: s.goal,
            templates: s.templates || [],
          });
          restored++;
        }
      }
      if (Array.isArray(data.intents)) {
        for (const i of data.intents) {
          updateIntentInDb(db, {
            intentKey: i.intentKey || i.intent_key,
            name: i.name,
            description: i.description,
            keywords: i.keywords,
            replyTemplate: i.replyTemplate || i.reply_template || "",
            nextStage: i.nextStage || i.next_stage,
          });
          restored++;
        }
      }
      const commentCats = data.commentCategories || data.comments;
      if (Array.isArray(commentCats)) {
        for (const c of commentCats) {
          updateCommentTemplatesInDb(db, c.category, c.templates || [], c.name);
          restored++;
        }
      }
    }
  });

  recordLocalAudit("cloud.backup.pull", { kind, restored });
  return { restored };
}

// ---------- Updates seen ----------

export async function ackUpdateSeen(component: string, version: string): Promise<void> {
  let seen: Record<string, string> = {};
  try {
    const cur = await accountFetch(`/api/account/blob?kind=${encodeURIComponent("meta.updates_seen")}`);
    if (cur.blob?.payload) seen = JSON.parse(cur.blob.payload);
  } catch {}
  seen[component] = version;
  seen.ackedAt = new Date().toISOString();
  await accountFetch("/api/account/blob", {
    method: "POST",
    body: { kind: "meta.updates_seen", payload: JSON.stringify(seen), encrypted: false },
  });
}

export async function getUpdatesSeen(): Promise<Record<string, string>> {
  try {
    const cur = await accountFetch(`/api/account/blob?kind=${encodeURIComponent("meta.updates_seen")}`);
    if (cur.blob?.payload) return JSON.parse(cur.blob.payload);
  } catch {}
  return {};
}

// ---------- Devices ----------

export async function listCloudDevices() {
  return accountFetch("/api/account/devices");
}

export async function revokeCloudDevice(clientId: string, reason?: string) {
  return accountFetch("/api/account/devices/revoke", {
    method: "POST",
    body: { clientId, reason },
  });
}

export async function listCloudAudit(limit = 50) {
  return accountFetch(`/api/account/audit?limit=${limit}`);
}

/** Heartbeat hook: nếu máy bị revoke từ web → xóa identity local (giữ dữ liệu làm việc local). */
export async function handleHeartbeatRevokeFlag(revoked: boolean): Promise<void> {
  if (!revoked) return;
  setTelemetryUser(null);
  setLocalFirebaseIdToken(null);
  recordLocalAudit("device.revoked_remote", { hostname: os.hostname() });
  try {
    fs.writeFileSync(
      path.join(getOtterDir(), "device-revoked.json"),
      JSON.stringify({ at: new Date().toISOString(), hostname: os.hostname() }, null, 2),
      "utf-8"
    );
  } catch {}
}

export function getDeviceRevokedFlag(): { at: string } | null {
  try {
    return JSON.parse(fs.readFileSync(path.join(getOtterDir(), "device-revoked.json"), "utf-8"));
  } catch {
    return null;
  }
}

export function clearDeviceRevokedFlag(): void {
  try {
    fs.rmSync(path.join(getOtterDir(), "device-revoked.json"), { force: true });
  } catch {}
}
