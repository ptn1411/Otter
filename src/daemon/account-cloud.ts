/**
 * Client Account Cloud cho Otter Daemon / Dashboard local.
 * Sync config, backup mã hóa, audit, kiểm tra revoke thiết bị.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import * as crypto from "node:crypto";
import * as os from "node:os";
import { getDatabase, getOtterDir } from "./db";
import { getTelemetryUser, setTelemetryUser } from "./telemetry";
import { generateSupportCode } from "./license/support-code";
import { loadToolGroupConfig, resetToolGroupConfig } from "./tool-groups";
import { loadMcpConfig, saveMcpConfig } from "./mcp-gateway";
import { listBookmarks } from "./bookmarks";
import { listCustomCommands } from "./custom-commands";
import { getFullPlaybookOverview, updatePlaybookStepInDb, updateIntentInDb, updateCommentTemplatesInDb } from "./fb-sales";

const LICENSE_API = (
  process.env.OTTER_TELEMETRY_URL ||
  process.env.OTTER_LICENSE_URL ||
  "https://license.gpt.io.vn"
).replace(/\/+$/, "");

export type CloudKind =
  | "config.tool_groups"
  | "config.mcp"
  | "backup.bookmarks"
  | "backup.commands"
  | "backup.fb_playbook"
  | "meta.updates_seen";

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

async function accountFetch(pathname: string, opts: { method?: string; body?: any; idToken?: string } = {}) {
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
  // Không đẩy env secrets plaintext — che giá trị env
  const safe = JSON.parse(JSON.stringify(mcp));
  if (safe?.mcpServers) {
    for (const key of Object.keys(safe.mcpServers)) {
      const s = safe.mcpServers[key];
      if (s?.env && typeof s.env === "object") {
        for (const ek of Object.keys(s.env)) {
          if (s.env[ek]) s.env[ek] = "${REDACTED}";
        }
      }
      if (s?.headers && typeof s.headers === "object") {
        for (const hk of Object.keys(s.headers)) {
          if (/auth|token|key/i.test(hk) && s.headers[hk]) s.headers[hk] = "${REDACTED}";
        }
      }
    }
  }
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

  const tg = await accountFetch(`/api/account/blob?kind=${encodeURIComponent("config.tool_groups")}`);
  if (tg.blob?.payload) {
    pulled.push("config.tool_groups");
    const data = JSON.parse(tg.blob.payload);
    const p = path.join(getOtterDir(), "tool-groups.json");
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, JSON.stringify({ disabledGroups: data.disabledGroups || [] }, null, 2), "utf-8");
    resetToolGroupConfig();
    applied.push("config.tool_groups");
  }

  const mcp = await accountFetch(`/api/account/blob?kind=${encodeURIComponent("config.mcp")}`);
  if (mcp.blob?.payload) {
    pulled.push("config.mcp");
    const data = JSON.parse(mcp.blob.payload);
    // Merge: giữ env local nếu cloud bị REDACTED
    const local = await loadMcpConfig();
    if (data?.mcpServers && local?.mcpServers) {
      for (const [k, remote] of Object.entries<any>(data.mcpServers)) {
        const loc = local.mcpServers[k];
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
    await saveMcpConfig(data);
    applied.push("config.mcp");
  }

  recordLocalAudit("cloud.config.pull", { pulled, applied });
  return { pulled, applied };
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

/** Heartbeat hook: nếu máy bị revoke từ web → xóa identity local. */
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
