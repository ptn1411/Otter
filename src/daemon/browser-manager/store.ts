import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import type { Database } from "bun:sqlite";
import { getDatabase, getOtterDir } from "../db";
import { DEFAULT_PROXY_CONFIG, parseProxyString, toPublicProxy } from "./proxy-bridge";
import { getVirtualDevicePreset, pickUniqueVirtualDevice, VIRTUAL_DEVICE_PRESETS } from "./virtual-devices";
import type {
  BrowserEmulationConfig,
  BrowserExtension,
  BrowserGroup,
  BrowserProfile,
  BrowserProxyConfig,
  PublicBrowserProfile,
} from "./types";

const FALLBACK_PRESET = VIRTUAL_DEVICE_PRESETS[0]!;

export const DEFAULT_EMULATION_CONFIG: BrowserEmulationConfig = {
  timezoneMode: "auto_ip",
  timezone: "Asia/Ho_Chi_Minh",
  locale: "vi-VN",
  acceptLanguage: "vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7",
  userAgent: "",
  platform: FALLBACK_PRESET.platform,
  webrtcMode: "disable_non_proxied_udp",
  geolocationMode: "off",
  deviceSpoofEnabled: true,
  devicePresetId: FALLBACK_PRESET.id,
  deviceLabel: FALLBACK_PRESET.shortLabel,
  deviceOs: FALLBACK_PRESET.os,
  hardwareConcurrency: FALLBACK_PRESET.hardwareConcurrency,
  deviceMemory: FALLBACK_PRESET.deviceMemory,
  screenWidth: FALLBACK_PRESET.screenWidth,
  screenHeight: FALLBACK_PRESET.screenHeight,
  devicePixelRatio: FALLBACK_PRESET.devicePixelRatio,
  webglVendor: FALLBACK_PRESET.webglVendor,
  webglRenderer: FALLBACK_PRESET.webglRenderer,
  canvasMode: "noise",
  webglMode: "noise",
  webglMetaMasked: true,
  audioMode: "noise",
  clientRectMode: "noise",
  mediaDevicesMasked: true,
  mediaAudioInputs: FALLBACK_PRESET.mediaAudioInputs,
  mediaAudioOutputs: FALLBACK_PRESET.mediaAudioOutputs,
  mediaVideoInputs: FALLBACK_PRESET.mediaVideoInputs,
  noiseSeed: 135792468,
};

export function getProfilesRootDir(): string {
  const dir = path.join(getOtterDir(), "browser-profiles");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function getExtensionsRootDir(): string {
  const dir = path.join(getOtterDir(), "browser-extensions");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function normalizeEmulationConfig(raw?: Partial<BrowserEmulationConfig> | null): BrowserEmulationConfig {
  const r = raw ?? {};
  const preset = getVirtualDevicePreset(r.devicePresetId) ?? FALLBACK_PRESET;
  const locale = String(r.locale ?? DEFAULT_EMULATION_CONFIG.locale).trim() || "vi-VN";
  const deviceOs =
    r.deviceOs === "macos" || r.deviceOs === "linux" || r.deviceOs === "android" || r.deviceOs === "windows"
      ? r.deviceOs
      : preset.os;
  return {
    timezoneMode: r.timezoneMode === "custom" ? "custom" : "auto_ip",
    timezone: String(r.timezone ?? DEFAULT_EMULATION_CONFIG.timezone).trim() || "Asia/Ho_Chi_Minh",
    locale,
    acceptLanguage:
      String(r.acceptLanguage ?? "").trim() ||
      `${locale},${locale.split("-")[0] || "en"};q=0.9,en-US;q=0.8,en;q=0.7`,
    userAgent: String(r.userAgent ?? "").trim(),
    platform: String(r.platform ?? "").trim() || preset.platform,
    webrtcMode:
      r.webrtcMode === "default" ? "default" : r.webrtcMode === "disabled" ? "disabled" : "disable_non_proxied_udp",
    geolocationMode: r.geolocationMode === "custom" ? "custom" : "off",
    ...(typeof r.latitude === "number" && Number.isFinite(r.latitude) ? { latitude: r.latitude } : {}),
    ...(typeof r.longitude === "number" && Number.isFinite(r.longitude) ? { longitude: r.longitude } : {}),
    ...(typeof r.accuracy === "number" && Number.isFinite(r.accuracy) ? { accuracy: r.accuracy } : {}),
    deviceSpoofEnabled: r.deviceSpoofEnabled !== undefined ? Boolean(r.deviceSpoofEnabled) : true,
    devicePresetId: String(r.devicePresetId ?? preset.id) || preset.id,
    deviceLabel: String(r.deviceLabel ?? preset.shortLabel) || preset.shortLabel,
    deviceOs,
    hardwareConcurrency:
      typeof r.hardwareConcurrency === "number" && r.hardwareConcurrency > 0
        ? r.hardwareConcurrency
        : preset.hardwareConcurrency,
    deviceMemory:
      typeof r.deviceMemory === "number" && r.deviceMemory > 0 ? r.deviceMemory : preset.deviceMemory,
    screenWidth:
      typeof r.screenWidth === "number" && r.screenWidth > 0 ? r.screenWidth : preset.screenWidth,
    screenHeight:
      typeof r.screenHeight === "number" && r.screenHeight > 0 ? r.screenHeight : preset.screenHeight,
    devicePixelRatio:
      typeof r.devicePixelRatio === "number" && r.devicePixelRatio > 0
        ? r.devicePixelRatio
        : preset.devicePixelRatio,
    webglVendor: String(r.webglVendor ?? "").trim() || preset.webglVendor,
    webglRenderer: String(r.webglRenderer ?? "").trim() || preset.webglRenderer,
    canvasMode: r.canvasMode === "real" ? "real" : "noise",
    webglMode: r.webglMode === "real" ? "real" : "noise",
    webglMetaMasked: r.webglMetaMasked !== undefined ? Boolean(r.webglMetaMasked) : true,
    audioMode: r.audioMode === "real" ? "real" : "noise",
    clientRectMode: r.clientRectMode === "real" ? "real" : "noise",
    mediaDevicesMasked: r.mediaDevicesMasked !== undefined ? Boolean(r.mediaDevicesMasked) : true,
    mediaAudioInputs:
      typeof r.mediaAudioInputs === "number" && r.mediaAudioInputs >= 0
        ? r.mediaAudioInputs
        : preset.mediaAudioInputs,
    mediaAudioOutputs:
      typeof r.mediaAudioOutputs === "number" && r.mediaAudioOutputs >= 0
        ? r.mediaAudioOutputs
        : preset.mediaAudioOutputs,
    mediaVideoInputs:
      typeof r.mediaVideoInputs === "number" && r.mediaVideoInputs >= 0
        ? r.mediaVideoInputs
        : preset.mediaVideoInputs,
    noiseSeed: typeof r.noiseSeed === "number" && r.noiseSeed > 0 ? r.noiseSeed : 135792468,
  };
}

function normalizeProxyConfig(
  raw?: Partial<BrowserProxyConfig> | string | null,
  existing?: BrowserProxyConfig | null,
  keepExistingPassword = true,
): BrowserProxyConfig {
  const r = typeof raw === "string" ? parseProxyString(raw) : (raw ?? {});
  const type = r.type && ["none", "http", "https", "socks5"].includes(r.type) ? r.type : "none";
  const host = String(r.host ?? "").trim();
  const port = Number(r.port ?? 0) || 0;
  const username = String(r.username ?? "");
  let password = r.password !== undefined ? String(r.password) : "";

  if (
    keepExistingPassword &&
    !password &&
    existing &&
    existing.password &&
    existing.type === type &&
    existing.host === host &&
    existing.port === port &&
    existing.username === username
  ) {
    password = existing.password;
  }

  return {
    type,
    host,
    port,
    username,
    password,
    allowInsecureTls: Boolean(r.allowInsecureTls),
  };
}

function ensureDefaultGroups(db: Database): void {
  const row = db.query("SELECT COUNT(*) as cnt FROM browser_groups").get() as { cnt?: number } | null;
  if ((row?.cnt ?? 0) > 0) return;

  const now = Date.now();
  const defaults = [
    { id: "grp-default", name: "Mặc định", color: "#10b981", sortOrder: 0 },
    { id: "grp-social", name: "Mạng xã hội", color: "#3b82f6", sortOrder: 1 },
    { id: "grp-work", name: "Công việc", color: "#f59e0b", sortOrder: 2 },
  ];
  const stmt = db.prepare(
    "INSERT OR IGNORE INTO browser_groups (id, name, color, sort_order, created_at) VALUES (?, ?, ?, ?, ?)",
  );
  for (const g of defaults) {
    stmt.run(g.id, g.name, g.color, g.sortOrder, now);
  }
}

function mapGroupRow(r: any): BrowserGroup {
  return {
    id: String(r.id),
    name: String(r.name),
    color: String(r.color ?? "#10b981"),
    sortOrder: Number(r.sort_order ?? 0),
    createdAt: Number(r.created_at ?? 0),
  };
}

function mapProfileRow(r: any): BrowserProfile {
  let proxy: BrowserProxyConfig = { ...DEFAULT_PROXY_CONFIG };
  try {
    proxy = normalizeProxyConfig(JSON.parse(String(r.proxy_json ?? "{}")), null, false);
  } catch {}
  let emulation: BrowserEmulationConfig = { ...DEFAULT_EMULATION_CONFIG };
  try {
    emulation = normalizeEmulationConfig(JSON.parse(String(r.emulation_json ?? "{}")));
  } catch {}
  let extensionIds: string[] = [];
  try {
    const parsed = JSON.parse(String(r.extension_ids_json ?? "[]"));
    if (Array.isArray(parsed)) extensionIds = parsed.map(String);
  } catch {}

  return {
    id: String(r.id),
    name: String(r.name),
    groupId: r.group_id ? String(r.group_id) : null,
    notes: String(r.notes ?? ""),
    startupUrl: String(r.startup_url ?? ""),
    browserPath: String(r.browser_path ?? ""),
    proxy,
    emulation,
    extensionIds,
    useDefaultExtensions: Number(r.use_default_extensions ?? 1) === 1,
    lastOpenedAt: r.last_opened_at !== null && r.last_opened_at !== undefined ? Number(r.last_opened_at) : null,
    createdAt: Number(r.created_at ?? 0),
    updatedAt: Number(r.updated_at ?? 0),
  };
}

export function toPublicProfile(profile: BrowserProfile): PublicBrowserProfile {
  return {
    ...profile,
    proxy: toPublicProxy(profile.proxy),
  };
}

function mapExtensionRow(r: any): BrowserExtension {
  return {
    id: String(r.id),
    name: String(r.name),
    version: String(r.version ?? "1.0.0"),
    manifestVersion: Number(r.manifest_version ?? 3),
    description: String(r.description ?? ""),
    path: String(r.path),
    enabledByDefault: Number(r.enabled_by_default ?? 0) === 1,
    createdAt: Number(r.created_at ?? 0),
  };
}

export function listGroups(db: Database = getDatabase()): BrowserGroup[] {
  ensureDefaultGroups(db);
  const rows = db.query("SELECT * FROM browser_groups ORDER BY sort_order ASC, created_at ASC").all();
  return rows.map(mapGroupRow);
}

export function createGroup(
  name: string,
  color = "#10b981",
  db: Database = getDatabase(),
): BrowserGroup {
  ensureDefaultGroups(db);
  const trimmed = name.trim();
  if (!trimmed) throw new Error("Tên nhóm không được để trống");
  const id = `grp-${crypto.randomUUID().replace(/-/g, "").slice(0, 8)}`;
  const maxRow = db.query("SELECT COALESCE(MAX(sort_order), 0) as m FROM browser_groups").get() as { m?: number } | null;
  const sortOrder = Number(maxRow?.m ?? 0) + 1;
  const now = Date.now();
  db.run(
    "INSERT INTO browser_groups (id, name, color, sort_order, created_at) VALUES (?, ?, ?, ?, ?)",
    [id, trimmed, color || "#10b981", sortOrder, now],
  );
  const created = db.query("SELECT * FROM browser_groups WHERE id = ?").get(id);
  return mapGroupRow(created);
}

export function updateGroup(
  id: string,
  patch: { name?: string; color?: string },
  db: Database = getDatabase(),
): BrowserGroup {
  const existing = db.query("SELECT * FROM browser_groups WHERE id = ?").get(id);
  if (!existing) throw new Error(`Không tìm thấy nhóm ${id}`);
  const nextName = patch.name !== undefined ? patch.name.trim() : String((existing as any).name);
  if (!nextName) throw new Error("Tên nhóm không được để trống");
  const nextColor = patch.color !== undefined ? patch.color : String((existing as any).color);
  db.run("UPDATE browser_groups SET name = ?, color = ? WHERE id = ?", [nextName, nextColor, id]);
  return mapGroupRow(db.query("SELECT * FROM browser_groups WHERE id = ?").get(id));
}

export function deleteGroup(id: string, db: Database = getDatabase()): boolean {
  if (id === "grp-default") throw new Error("Không thể xóa nhóm Mặc định");
  db.run("UPDATE browser_profiles SET group_id = 'grp-default' WHERE group_id = ?", [id]);
  const res = db.run("DELETE FROM browser_groups WHERE id = ?", [id]);
  return res.changes > 0;
}

export function listProfiles(groupId?: string | null, db: Database = getDatabase()): PublicBrowserProfile[] {
  ensureDefaultGroups(db);
  const rows = groupId
    ? db.query("SELECT * FROM browser_profiles WHERE group_id = ? ORDER BY updated_at DESC").all(groupId)
    : db.query("SELECT * FROM browser_profiles ORDER BY updated_at DESC").all();
  return rows.map((r) => toPublicProfile(mapProfileRow(r)));
}

export function getProfile(id: string, db: Database = getDatabase()): BrowserProfile | null {
  const row = db.query("SELECT * FROM browser_profiles WHERE id = ?").get(id);
  return row ? mapProfileRow(row) : null;
}

export function getPublicProfile(id: string, db: Database = getDatabase()): PublicBrowserProfile | null {
  const p = getProfile(id, db);
  return p ? toPublicProfile(p) : null;
}

export interface CreateProfileInput {
  name: string;
  groupId?: string | null;
  notes?: string;
  startupUrl?: string;
  browserPath?: string;
  proxy?: Partial<BrowserProxyConfig> | string | null;
  emulation?: Partial<BrowserEmulationConfig> | null;
  extensionIds?: string[];
  useDefaultExtensions?: boolean;
}

export function listExistingEmulations(db: Database = getDatabase()): BrowserEmulationConfig[] {
  const rows = db.query("SELECT emulation_json FROM browser_profiles ORDER BY updated_at DESC").all() as Array<{
    emulation_json: string;
  }>;
  return rows.map((r) => {
    try {
      return normalizeEmulationConfig(JSON.parse(String(r.emulation_json ?? "{}")));
    } catch {
      return { ...DEFAULT_EMULATION_CONFIG };
    }
  });
}

export function createProfile(input: CreateProfileInput, db: Database = getDatabase()): PublicBrowserProfile {
  ensureDefaultGroups(db);
  const name = (input.name || "").trim();
  if (!name) throw new Error("Tên profile không được để trống");
  const id = `prof_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
  const now = Date.now();
  const groupId = input.groupId === undefined ? "grp-default" : input.groupId;
  const proxy = normalizeProxyConfig(input.proxy ?? null, null, false);

  const rawEmu = input.emulation ?? {};
  let emulationInput: Partial<BrowserEmulationConfig>;
  if (rawEmu.deviceSpoofEnabled === false) {
    emulationInput = { ...rawEmu, deviceSpoofEnabled: false };
  } else {
    const existingEmulations = listExistingEmulations(db);
    const picked = pickUniqueVirtualDevice({
      os: rawEmu.deviceOs,
      presetId: rawEmu.devicePresetId,
      existingEmulations,
    });
    // Preset base + explicit user overrides (e.g. timezone, locale, geolocation, custom noiseSeed)
    emulationInput = {
      ...picked.emulation,
      ...rawEmu,
      deviceSpoofEnabled: true,
      noiseSeed: rawEmu.noiseSeed || picked.emulation.noiseSeed,
    };
  }

  const emulation = normalizeEmulationConfig(emulationInput);
  const extensionIds = Array.isArray(input.extensionIds) ? input.extensionIds.map(String) : [];
  const useDefault = input.useDefaultExtensions !== false ? 1 : 0;

  db.run(
    `INSERT INTO browser_profiles
     (id, name, group_id, notes, startup_url, browser_path, proxy_json, emulation_json, extension_ids_json, use_default_extensions, last_opened_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
    [
      id,
      name,
      groupId || null,
      String(input.notes ?? ""),
      String(input.startupUrl ?? "").trim(),
      String(input.browserPath ?? "").trim(),
      JSON.stringify(proxy),
      JSON.stringify(emulation),
      JSON.stringify(extensionIds),
      useDefault,
      now,
      now,
    ],
  );
  return getPublicProfile(id, db)!;
}

export interface UpdateProfileInput extends Partial<CreateProfileInput> {
  keepExistingPassword?: boolean;
}

export function updateProfile(
  id: string,
  patch: UpdateProfileInput,
  db: Database = getDatabase(),
): PublicBrowserProfile {
  const existing = getProfile(id, db);
  if (!existing) throw new Error(`Không tìm thấy profile ${id}`);

  const nextName = patch.name !== undefined ? patch.name.trim() : existing.name;
  if (!nextName) throw new Error("Tên profile không được để trống");

  const nextGroupId = patch.groupId !== undefined ? patch.groupId : existing.groupId;
  const nextNotes = patch.notes !== undefined ? String(patch.notes) : existing.notes;
  const nextStartupUrl = patch.startupUrl !== undefined ? String(patch.startupUrl).trim() : existing.startupUrl;
  const nextBrowserPath = patch.browserPath !== undefined ? String(patch.browserPath).trim() : existing.browserPath;
  const nextProxy =
    patch.proxy !== undefined
      ? normalizeProxyConfig(patch.proxy, existing.proxy, patch.keepExistingPassword !== false)
      : existing.proxy;
  const nextEmulation =
    patch.emulation !== undefined
      ? normalizeEmulationConfig({ ...existing.emulation, ...patch.emulation })
      : existing.emulation;
  const nextExtIds =
    patch.extensionIds !== undefined ? patch.extensionIds.map(String) : existing.extensionIds;
  const nextUseDefault =
    patch.useDefaultExtensions !== undefined ? patch.useDefaultExtensions : existing.useDefaultExtensions;

  db.run(
    `UPDATE browser_profiles
     SET name = ?, group_id = ?, notes = ?, startup_url = ?, browser_path = ?,
         proxy_json = ?, emulation_json = ?, extension_ids_json = ?, use_default_extensions = ?, updated_at = ?
     WHERE id = ?`,
    [
      nextName,
      nextGroupId || null,
      nextNotes,
      nextStartupUrl,
      nextBrowserPath,
      JSON.stringify(nextProxy),
      JSON.stringify(nextEmulation),
      JSON.stringify(nextExtIds),
      nextUseDefault ? 1 : 0,
      Date.now(),
      id,
    ],
  );
  return getPublicProfile(id, db)!;
}

export function cloneProfile(id: string, db: Database = getDatabase()): PublicBrowserProfile {
  const src = getProfile(id, db);
  if (!src) throw new Error(`Không tìm thấy profile ${id}`);
  const existingEmulations = listExistingEmulations(db);
  const picked = src.emulation.deviceSpoofEnabled
    ? pickUniqueVirtualDevice({ os: src.emulation.deviceOs, existingEmulations })
    : null;
  return createProfile(
    {
      name: `${src.name} (Copy)`,
      groupId: src.groupId,
      notes: src.notes,
      startupUrl: src.startupUrl,
      browserPath: src.browserPath,
      proxy: { ...src.proxy },
      emulation: picked
        ? {
            ...src.emulation,
            ...picked.emulation,
          }
        : { ...src.emulation },
      extensionIds: [...src.extensionIds],
      useDefaultExtensions: src.useDefaultExtensions,
    },
    db,
  );
}

export function moveProfilesToGroup(
  profileIds: string[],
  groupId: string | null,
  db: Database = getDatabase(),
): number {
  let updated = 0;
  const now = Date.now();
  for (const id of profileIds) {
    const res = db.run("UPDATE browser_profiles SET group_id = ?, updated_at = ? WHERE id = ?", [
      groupId || null,
      now,
      id,
    ]);
    updated += res.changes;
  }
  return updated;
}

export function deleteProfiles(
  profileIds: string[],
  deleteDiskData = true,
  db: Database = getDatabase(),
  profilesRootDir: string = getProfilesRootDir(),
): number {
  let deleted = 0;
  for (const id of profileIds) {
    const res = db.run("DELETE FROM browser_profiles WHERE id = ?", [id]);
    deleted += res.changes;
    if (deleteDiskData) {
      const resolvedRoot = path.resolve(profilesRootDir);
      const dir = path.resolve(resolvedRoot, id);
      if (dir.startsWith(resolvedRoot + path.sep) && fs.existsSync(dir)) {
        try {
          fs.rmSync(dir, { recursive: true, force: true });
        } catch {}
      }
    }
  }
  return deleted;
}

export function touchProfileOpened(id: string, db: Database = getDatabase()): void {
  const now = Date.now();
  db.run("UPDATE browser_profiles SET last_opened_at = ?, updated_at = ? WHERE id = ?", [now, now, id]);
}

export function listExtensions(db: Database = getDatabase()): BrowserExtension[] {
  const rows = db.query("SELECT * FROM browser_extensions ORDER BY created_at DESC").all();
  return rows.map(mapExtensionRow);
}

export function getExtension(id: string, db: Database = getDatabase()): BrowserExtension | null {
  const row = db.query("SELECT * FROM browser_extensions WHERE id = ?").get(id);
  return row ? mapExtensionRow(row) : null;
}

export function upsertExtension(
  ext: Omit<BrowserExtension, "id" | "createdAt"> & { id?: string },
  db: Database = getDatabase(),
): BrowserExtension {
  const existing = db.query("SELECT id FROM browser_extensions WHERE path = ?").get(ext.path) as { id: string } | null;
  const id = existing?.id ?? ext.id ?? `ext_${crypto.randomUUID().replace(/-/g, "").slice(0, 10)}`;
  const now = Date.now();

  if (existing) {
    db.run(
      `UPDATE browser_extensions
       SET name = ?, version = ?, manifest_version = ?, description = ?, enabled_by_default = ?
       WHERE id = ?`,
      [ext.name, ext.version, ext.manifestVersion, ext.description, ext.enabledByDefault ? 1 : 0, id],
    );
  } else {
    db.run(
      `INSERT INTO browser_extensions
       (id, name, version, manifest_version, description, path, enabled_by_default, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, ext.name, ext.version, ext.manifestVersion, ext.description, ext.path, ext.enabledByDefault ? 1 : 0, now],
    );
  }
  return getExtension(id, db)!;
}

export function toggleExtensionDefault(
  id: string,
  enabledByDefault: boolean,
  db: Database = getDatabase(),
): BrowserExtension | null {
  db.run("UPDATE browser_extensions SET enabled_by_default = ? WHERE id = ?", [enabledByDefault ? 1 : 0, id]);
  return getExtension(id, db);
}

export function deleteExtension(id: string, db: Database = getDatabase()): boolean {
  const profiles = db.query("SELECT id, extension_ids_json FROM browser_profiles").all() as Array<{
    id: string;
    extension_ids_json: string;
  }>;
  for (const p of profiles) {
    try {
      const ids: unknown = JSON.parse(p.extension_ids_json || "[]");
      if (Array.isArray(ids) && ids.includes(id)) {
        const filtered = ids.filter((x) => x !== id);
        db.run("UPDATE browser_profiles SET extension_ids_json = ? WHERE id = ?", [JSON.stringify(filtered), p.id]);
      }
    } catch {}
  }
  const res = db.run("DELETE FROM browser_extensions WHERE id = ?", [id]);
  return res.changes > 0;
}
