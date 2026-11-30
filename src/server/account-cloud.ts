/**
 * Account Cloud — lưu blob cấu hình/backup/audit theo Firebase UID
 * trên license-server (SQLite). Auth: Bearer Firebase ID token.
 */
import type { Database } from "bun:sqlite";

export const ACCOUNT_BLOB_KINDS = [
  "config.tool_groups",
  "config.mcp",
  "backup.bookmarks",
  "backup.commands",
  "backup.fb_playbook",
  "meta.updates_seen",
] as const;

export type AccountBlobKind = (typeof ACCOUNT_BLOB_KINDS)[number];

export function isAccountBlobKind(k: string): k is AccountBlobKind {
  return (ACCOUNT_BLOB_KINDS as readonly string[]).includes(k);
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
  encrypted: boolean
): { ok: true; updated_at: string } {
  const updatedAt = new Date().toISOString();
  db.run(
    `INSERT INTO user_blobs (firebase_uid, kind, payload, encrypted, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(firebase_uid, kind) DO UPDATE SET
       payload = excluded.payload,
       encrypted = excluded.encrypted,
       updated_at = excluded.updated_at`,
    [uid, kind, payload, encrypted ? 1 : 0, updatedAt]
  );
  return { ok: true, updated_at: updatedAt };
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
