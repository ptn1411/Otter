/**
 * Account Cloud — lưu blob cấu hình/sync/backup/audit theo Firebase UID
 * trên license-server (SQLite) và đồng bộ mirror sang Firestore qua Firebase Admin SDK.
 * Auth: Bearer Firebase ID token. Firestore rules giữ deny-all ở client.
 */
import type { Database } from "bun:sqlite";
import { getApps } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

export const ACCOUNT_BLOB_KINDS = [
  "sync.ai_memories",
  "sync.bookmarks",
  "sync.skill_links",
  "sync.commands",
  "sync.tool_prefs",
  "config.tool_groups",
  "config.mcp",
  "backup.bookmarks",
  "backup.commands",
  "backup.fb_playbook",
  "meta.updates_seen",
] as const;

export const SYNC_BUNDLE_KINDS = [
  "sync.ai_memories",
  "sync.bookmarks",
  "sync.skill_links",
  "sync.commands",
  "sync.tool_prefs",
  "config.tool_groups",
  "config.mcp",
] as const;

export type AccountBlobKind = (typeof ACCOUNT_BLOB_KINDS)[number];

export function isAccountBlobKind(k: string): k is AccountBlobKind {
  return (ACCOUNT_BLOB_KINDS as readonly string[]).includes(k);
}

export interface FirestoreSyncDoc {
  uid: string;
  kind: string;
  encrypted: boolean;
  updated_at: string;
  schema_version: number;
  data: unknown;
  raw?: string;
}

export interface FirestoreSyncAdapter {
  isAvailable(): boolean;
  writeDoc(uid: string, kind: string, doc: FirestoreSyncDoc): Promise<boolean>;
  readDoc(uid: string, kind: string): Promise<FirestoreSyncDoc | null>;
  readAllDocs(uid: string): Promise<FirestoreSyncDoc[]>;
}

const FIRESTORE_TIMEOUT_MS = 5000;

async function withTimeout<T>(promise: Promise<T>, ms = FIRESTORE_TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Firestore operation timeout")), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

const defaultFirestoreAdapter: FirestoreSyncAdapter = {
  isAvailable() {
    return getApps().length > 0;
  },
  async writeDoc(uid, kind, doc) {
    if (getApps().length === 0) return false;
    const fsDb = getFirestore();
    const ref = fsDb.collection("otter_users").doc(uid).collection("sync").doc(kind);
    await withTimeout(ref.set(doc, { merge: false }));
    return true;
  },
  async readDoc(uid, kind) {
    if (getApps().length === 0) return null;
    const fsDb = getFirestore();
    const ref = fsDb.collection("otter_users").doc(uid).collection("sync").doc(kind);
    const snap = await withTimeout(ref.get());
    if (!snap.exists) return null;
    return snap.data() as FirestoreSyncDoc;
  },
  async readAllDocs(uid) {
    if (getApps().length === 0) return [];
    const fsDb = getFirestore();
    const col = fsDb.collection("otter_users").doc(uid).collection("sync");
    const snap = await withTimeout(col.get());
    return snap.docs.map((d) => d.data() as FirestoreSyncDoc);
  },
};

let activeFirestoreAdapter: FirestoreSyncAdapter = defaultFirestoreAdapter;

export function setFirestoreAdapterForTests(adapter: FirestoreSyncAdapter | null): void {
  activeFirestoreAdapter = adapter || defaultFirestoreAdapter;
}

/**
 * Bảo vệ nhiều lớp: luôn che mọi secret (env, auth/token/key headers) trong config.mcp
 * trước khi ghi xuống SQLite hoặc Firestore.
 */
export function sanitizeMcpBlobPayload(payload: string): string {
  try {
    const parsed = JSON.parse(payload);
    if (!parsed || typeof parsed !== "object" || !parsed.mcpServers || typeof parsed.mcpServers !== "object") {
      return payload;
    }
    for (const key of Object.keys(parsed.mcpServers)) {
      const s = parsed.mcpServers[key];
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
    return JSON.stringify(parsed);
  } catch {
    return payload;
  }
}

export function ensureAccountCloudTables(db: Database): void {
  db.run(`
    CREATE TABLE IF NOT EXISTS user_blobs (
      firebase_uid TEXT NOT NULL,
      kind TEXT NOT NULL,
      payload TEXT NOT NULL,
      encrypted INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (firebase_uid, kind)
    );
    CREATE INDEX IF NOT EXISTS idx_user_blobs_uid ON user_blobs(firebase_uid);

    CREATE TABLE IF NOT EXISTS user_audit_events (
      id TEXT PRIMARY KEY,
      firebase_uid TEXT NOT NULL,
      client_id TEXT,
      action TEXT NOT NULL,
      detail TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_user_audit_uid_created
      ON user_audit_events(firebase_uid, created_at DESC);
  `);
  try {
    db.run("CREATE INDEX IF NOT EXISTS idx_active_users_firebase_uid ON active_users(firebase_uid)");
  } catch {}
}

export function extractBearerOrBodyToken(req: Request, body?: any): string {
  const auth = req.headers.get("authorization") || "";
  if (auth.toLowerCase().startsWith("bearer ")) {
    return auth.slice(7).trim();
  }
  return String(body?.idToken || body?.id_token || "").trim();
}

export function upsertUserBlob(
  db: Database,
  uid: string,
  kind: string,
  payload: string,
  encrypted: boolean,
  customUpdatedAt?: string
): { ok: true; updated_at: string } {
  const cleanPayload = kind === "config.mcp" ? sanitizeMcpBlobPayload(payload) : payload;
  const updatedAt = customUpdatedAt || new Date().toISOString();
  db.run(
    `INSERT INTO user_blobs (firebase_uid, kind, payload, encrypted, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(firebase_uid, kind) DO UPDATE SET
       payload = excluded.payload,
       encrypted = excluded.encrypted,
       updated_at = excluded.updated_at`,
    [uid, kind, cleanPayload, encrypted ? 1 : 0, updatedAt]
  );
  return { ok: true, updated_at: updatedAt };
}

function toFirestoreSyncDoc(uid: string, kind: string, payload: string, encrypted: boolean, updatedAt: string): FirestoreSyncDoc {
  if (encrypted) {
    return {
      uid,
      kind,
      encrypted: true,
      updated_at: updatedAt,
      schema_version: 1,
      data: payload,
    };
  }
  try {
    const parsed = JSON.parse(payload);
    return {
      uid,
      kind,
      encrypted: false,
      updated_at: updatedAt,
      schema_version: 1,
      data: parsed,
    };
  } catch {
    return {
      uid,
      kind,
      encrypted: false,
      updated_at: updatedAt,
      schema_version: 1,
      data: null,
      raw: payload,
    };
  }
}

function payloadFromFirestoreDoc(doc: FirestoreSyncDoc): string {
  if (doc.encrypted) return String(doc.data ?? doc.raw ?? "");
  if (doc.raw !== undefined) return String(doc.raw);
  return JSON.stringify(doc.data ?? {});
}

export async function upsertUserBlobWithMirror(
  db: Database,
  uid: string,
  kind: string,
  payload: string,
  encrypted: boolean
): Promise<{ ok: true; updated_at: string; firestoreMirrored: boolean }> {
  const cleanPayload = kind === "config.mcp" ? sanitizeMcpBlobPayload(payload) : payload;
  const saved = upsertUserBlob(db, uid, kind, cleanPayload, encrypted);
  let firestoreMirrored = false;

  if (activeFirestoreAdapter.isAvailable()) {
    try {
      const doc = toFirestoreSyncDoc(uid, kind, cleanPayload, encrypted, saved.updated_at);
      firestoreMirrored = await activeFirestoreAdapter.writeDoc(uid, kind, doc);
    } catch (err: any) {
      console.warn(`[AccountCloud] Firestore mirror lỗi (${uid}/${kind}):`, err?.message || err);
    }
  }

  return { ...saved, firestoreMirrored };
}

export function getUserBlob(
  db: Database,
  uid: string,
  kind: string
): { kind: string; payload: string; encrypted: boolean; updated_at: string } | null {
  const row = db
    .query(
      `SELECT kind, payload, encrypted, updated_at FROM user_blobs
       WHERE firebase_uid = ? AND kind = ?`
    )
    .get(uid, kind) as any;
  if (!row) return null;
  return {
    kind: row.kind,
    payload: row.payload,
    encrypted: Boolean(row.encrypted),
    updated_at: row.updated_at,
  };
}

export async function getUserBlobWithFallback(
  db: Database,
  uid: string,
  kind: string
): Promise<{ kind: string; payload: string; encrypted: boolean; updated_at: string } | null> {
  const local = getUserBlob(db, uid, kind);
  if (local) return local;

  if (!activeFirestoreAdapter.isAvailable()) return null;
  try {
    const remote = await activeFirestoreAdapter.readDoc(uid, kind);
    if (!remote) return null;
    const payload = payloadFromFirestoreDoc(remote);
    const encrypted = Boolean(remote.encrypted);
    const updatedAt = remote.updated_at || new Date().toISOString();
    upsertUserBlob(db, uid, kind, payload, encrypted, updatedAt);
    return { kind, payload, encrypted, updated_at: updatedAt };
  } catch (err: any) {
    console.warn(`[AccountCloud] Firestore fallback lỗi (${uid}/${kind}):`, err?.message || err);
    return null;
  }
}

export function listUserBlobs(
  db: Database,
  uid: string
): Array<{ kind: string; encrypted: boolean; updated_at: string; size: number }> {
  const rows = db
    .query(
      `SELECT kind, encrypted, updated_at, length(payload) AS size
       FROM user_blobs WHERE firebase_uid = ? ORDER BY kind`
    )
    .all(uid) as any[];
  return rows.map((r) => ({
    kind: r.kind,
    encrypted: Boolean(r.encrypted),
    updated_at: r.updated_at,
    size: Number(r.size || 0),
  }));
}

async function hydrateMissingFromFirestore(db: Database, uid: string): Promise<void> {
  if (!activeFirestoreAdapter.isAvailable()) return;
  try {
    const existingKinds = new Set(listUserBlobs(db, uid).map((b) => b.kind));
    const missingSync = SYNC_BUNDLE_KINDS.some((k) => !existingKinds.has(k));
    if (!missingSync) return;

    const remoteDocs = await activeFirestoreAdapter.readAllDocs(uid);
    for (const doc of remoteDocs) {
      const kind = String(doc?.kind || "");
      if (!kind || !isAccountBlobKind(kind) || existingKinds.has(kind)) continue;
      const payload = payloadFromFirestoreDoc(doc);
      const encrypted = Boolean(doc.encrypted);
      const updatedAt = doc.updated_at || new Date().toISOString();
      upsertUserBlob(db, uid, kind, payload, encrypted, updatedAt);
    }
  } catch (err: any) {
    console.warn(`[AccountCloud] Firestore hydrate bundle lỗi (${uid}):`, err?.message || err);
  }
}

export async function listUserBlobsWithFallback(
  db: Database,
  uid: string
): Promise<Array<{ kind: string; encrypted: boolean; updated_at: string; size: number }>> {
  await hydrateMissingFromFirestore(db, uid);
  return listUserBlobs(db, uid);
}

export async function getSyncBundleWithFallback(
  db: Database,
  uid: string
): Promise<Record<string, { payload: string; encrypted: boolean; updated_at: string }>> {
  await hydrateMissingFromFirestore(db, uid);
  const blobs: Record<string, { payload: string; encrypted: boolean; updated_at: string }> = {};
  const rows = db
    .query(
      `SELECT kind, payload, encrypted, updated_at FROM user_blobs
       WHERE firebase_uid = ?`
    )
    .all(uid) as any[];
  for (const r of rows) {
    if (!(SYNC_BUNDLE_KINDS as readonly string[]).includes(r.kind)) continue;
    blobs[r.kind] = {
      payload: r.payload,
      encrypted: Boolean(r.encrypted),
      updated_at: r.updated_at,
    };
  }
  return blobs;
}

export function listUserDevices(db: Database, uid: string, onlineWindowMs: number) {
  const cutoff = new Date(Date.now() - onlineWindowMs).toISOString();
  const rows = db
    .query(
      `SELECT client_id, email, display_name, app_version, platform, arch, hostname,
              source, ip_address, first_seen_at, last_seen_at, heartbeat_count, status
       FROM active_users
       WHERE firebase_uid = ?
       ORDER BY last_seen_at DESC
       LIMIT 100`
    )
    .all(uid) as any[];
  return rows.map((r) => ({
    clientId: r.client_id,
    email: r.email,
    displayName: r.display_name,
    version: r.app_version,
    platform: r.platform,
    arch: r.arch,
    hostname: r.hostname,
    source: r.source,
    ip: r.ip_address,
    firstSeenAt: r.first_seen_at,
    lastSeenAt: r.last_seen_at,
    heartbeatCount: r.heartbeat_count,
    status: r.status,
    online: r.status !== "revoked" && String(r.last_seen_at) >= cutoff,
  }));
}

export function revokeUserDevice(
  db: Database,
  uid: string,
  clientId: string,
  reason?: string
): { ok: boolean; error?: string } {
  const row = db
    .query(`SELECT firebase_uid, status FROM active_users WHERE client_id = ?`)
    .get(clientId) as any;
  if (!row) return { ok: false, error: "Không tìm thấy thiết bị" };
  if (row.firebase_uid !== uid) return { ok: false, error: "Thiết bị không thuộc tài khoản này" };
  db.run(`UPDATE active_users SET status = 'revoked' WHERE client_id = ? AND firebase_uid = ?`, [
    clientId,
    uid,
  ]);
  appendUserAudit(db, {
    firebase_uid: uid,
    client_id: clientId,
    action: "device.revoke",
    detail: reason || "revoked_from_web",
  });
  return { ok: true };
}

export function isDeviceRevoked(db: Database, clientId: string): boolean {
  const row = db.query(`SELECT status FROM active_users WHERE client_id = ?`).get(clientId) as any;
  return Boolean(row && row.status === "revoked");
}

export function appendUserAudit(
  db: Database,
  input: {
    firebase_uid: string;
    client_id?: string | null;
    action: string;
    detail?: string | null;
    id?: string;
  }
): string {
  const id = input.id || crypto.randomUUID();
  const createdAt = new Date().toISOString();
  db.run(
    `INSERT INTO user_audit_events (id, firebase_uid, client_id, action, detail, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [
      id,
      input.firebase_uid,
      input.client_id || null,
      String(input.action).slice(0, 120),
      input.detail ? String(input.detail).slice(0, 4000) : null,
      createdAt,
    ]
  );
  return id;
}

export function listUserAudit(
  db: Database,
  uid: string,
  limit = 50
): Array<{
  id: string;
  clientId: string | null;
  action: string;
  detail: string | null;
  createdAt: string;
}> {
  const rows = db
    .query(
      `SELECT id, client_id, action, detail, created_at
       FROM user_audit_events
       WHERE firebase_uid = ?
       ORDER BY created_at DESC
       LIMIT ?`
    )
    .all(uid, Math.min(Math.max(limit, 1), 200)) as any[];
  return rows.map((r) => ({
    id: r.id,
    clientId: r.client_id,
    action: r.action,
    detail: r.detail,
    createdAt: r.created_at,
  }));
}

export function ingestAuditBatch(
  db: Database,
  uid: string,
  events: Array<{ id?: string; client_id?: string; action: string; detail?: string; created_at?: string }>
): number {
  let n = 0;
  for (const ev of events.slice(0, 100)) {
    if (!ev?.action) continue;
    const id = ev.id || crypto.randomUUID();
    const createdAt = ev.created_at || new Date().toISOString();
    try {
      db.run(
        `INSERT OR IGNORE INTO user_audit_events (id, firebase_uid, client_id, action, detail, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          id,
          uid,
          ev.client_id || null,
          String(ev.action).slice(0, 120),
          ev.detail ? String(ev.detail).slice(0, 4000) : null,
          createdAt,
        ]
      );
      n++;
    } catch {}
  }
  return n;
}
