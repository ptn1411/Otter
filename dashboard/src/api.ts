/**
 * Lớp gọi API của Otter daemon cho Dashboard.
 *
 * Xác thực: daemon miễn trừ mạng tin cậy (localhost/LAN/Tailscale) khi chưa đặt
 * OTTER_API_KEY; truy cập từ Internet qua tunnel cần token. Dashboard nhận token
 * qua tham số ?token= trên URL, lưu vào sessionStorage và gửi kèm mọi request.
 */

const TOKEN_KEY = "otter_dashboard_token";

export function initTokenFromUrl(): void {
  const params = new URLSearchParams(window.location.search);
  const t = params.get("token");
  if (t) {
    sessionStorage.setItem(TOKEN_KEY, t);
    params.delete("token");
    const q = params.toString();
    window.history.replaceState(
      null,
      "",
      window.location.pathname + (q ? `?${q}` : "") + window.location.hash
    );
  }
}

export function getToken(): string | null {
  return sessionStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string): void {
  if (token) sessionStorage.setItem(TOKEN_KEY, token);
  else sessionStorage.removeItem(TOKEN_KEY);
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function api<T = any>(path: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const token = getToken();
  if (token) headers["Authorization"] = `Bearer ${token}`;
  const res = await fetch(path, { ...init, headers: { ...headers, ...(init?.headers || {}) } });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const data = await res.json();
      if (data?.error) msg = String(data.error);
      else if (data?.message) msg = String(data.message);
    } catch {}
    throw new ApiError(res.status, msg);
  }
  return (await res.json()) as T;
}

export const apiGet = <T = any>(path: string) => api<T>(path);
export const apiPost = <T = any>(path: string, body?: unknown) =>
  api<T>(path, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) });
export const apiPatch = <T = any>(path: string, body?: unknown) =>
  api<T>(path, { method: "PATCH", body: body === undefined ? undefined : JSON.stringify(body) });
export const apiDelete = <T = any>(path: string) => api<T>(path, { method: "DELETE" });

export function fmtTokens(n: number): string {
  return n >= 1000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k` : String(n);
}

export function fmtUptime(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return h > 0 ? `${h} giờ ${m} phút` : `${m} phút`;
}

export function fmtDate(ts: number | string | null | undefined): string {
  if (!ts) return "—";
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? String(ts) : d.toLocaleString("vi-VN");
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/* ── Kiểu dữ liệu theo API daemon ─────────────────────────────── */

export interface HealthInfo {
  status: string;
  service: string;
  version: string;
  platform: string;
  uptime: number;
  port: number;
  tailscaleIp: string | null;
  tunnelStatus: string;
  socialBotConnected: boolean;
  phoneCloud?: { devices: number; online: number; viewers: number };
  externalMcpServers: { total: number; connected: number };
}

export interface TunnelInfo {
  status: string;
  provider?: "cloudflare" | "tunnelvn" | string | null;
  url: string | null;
  mcpUrl: string | null;
  sseUrl: string | null;
  error: string | null;
  tunnelvn?: {
    available?: boolean;
    binary?: string | null;
    loggedIn?: boolean;
    email?: string | null;
    subdomain?: string | null;
    backend?: string;
    region?: string | null;
    guideUrl?: string;
    registerUrl?: string;
    installWinUrl?: string;
    installShUrl?: string;
  };
  cloudflare?: {
    available?: boolean;
    binary?: string | null;
  };
}

export interface LicenseInfo {
  licensed: boolean;
  reason?: string;
  payload?: {
    license_type?: string;
    tier?: string;
    package?: string;
    expires_at?: string;
    customer?: string;
    email?: string;
  } | null;
  supportCode: string;
  isLeased?: boolean;
  isGracePeriod?: boolean;
}

export interface ToolGroupInfo {
  id: string;
  nameVi: string;
  nameEn: string;
  descVi: string;
  descEn: string;
  toolCount: number;
  estTokens: number;
  enabled: boolean;
  liveToolCount: number;
}

export interface ToolGroupsResponse {
  groups: ToolGroupInfo[];
  totalTools: number;
  enabledTools: number;
  totalEstTokens: number;
  enabledEstTokens: number;
  liveSessions: number;
}

export interface UpdateStatus {
  currentVersion: string;
  latestVersion: string | null;
  updateAvailable: boolean;
  mandatory: boolean;
  downloadUrl: string | null;
  sha256: string | null;
  changelog: string | null;
  lastCheckedAt: string | null;
  autoUpdateEnabled: boolean;
  isCompiledBinary: boolean;
  lastError: string | null;
}

export interface OAuthClientInfo {
  clientId: string;
  clientName: string;
  redirectUris: string[];
  createdAt: number;
  activeTokens: number;
  lastIssuedAt: number | null;
}

export interface ExternalMcpServer {
  name: string;
  status: string;
  toolsCount: number;
  url?: string;
  error?: string;
}

export interface CustomCommandItem {
  id: string;
  icon?: string;
  slash: string;
  title: string;
  description?: string;
  promptTemplate: string;
  isPinned?: boolean;
}

export interface OtterSettings {
  browserEngine: "cdp";
  cdpHeadless: boolean;
  cdpHud: boolean;
  cdpAutoClose: boolean;
  cdpPort: number;
  cdpWsEndpoint?: string;
  browserPath: string;
  userDataDir: string;
  fullAccess: boolean;
  strictWorkspace: boolean;
  autoTunnel: boolean;
  tunnelProvider?: "cloudflare" | "tunnelvn";
  tunnelvnSubdomain?: string;
  apiKey: string;
  gpmApiPort: number;
  antigravityBin: string;
}

export interface BrowserEngineInfo {
  mode: "cdp";
  activeEngine?: "cdp" | "none";
  cdp?: { available: boolean; port: number; wsEndpoint?: string };
  headless?: boolean;
  hud?: boolean;
  autoClose?: boolean;
  port?: number;
  cdpPort?: number;
  wsEndpoint?: string;
  browserPath?: string;
  userDataDir?: string;
  benchmark?: {
    cdp?: { latencyMs: number };
    recommendation?: string;
  };
}

export interface ChromeProfileItem {
  name: string;
  directory: string;
}

export interface DetectedBrowserInfo {
  id: string;
  name: string;
  path: string;
  version: string | null;
  isChrome137Plus: boolean;
}

export interface DisplayItem {
  id: number;
  label: string;
  isPrimary: boolean;
  workArea: { x: number; y: number; width: number; height: number };
}

export interface BrowserGroupItem {
  id: string;
  name: string;
  color: string;
  sortOrder: number;
  createdAt: number;
}

export interface PublicBrowserProxy {
  type: "none" | "http" | "https" | "socks5";
  host: string;
  port: number;
  username: string;
  hasPassword: boolean;
  allowInsecureTls?: boolean;
  summary: string;
}

export type VirtualDeviceOs = "windows" | "macos" | "linux" | "android";

export interface VirtualDevicePresetItem {
  id: string;
  label: string;
  shortLabel: string;
  os: VirtualDeviceOs;
  osLabel: string;
  platform: string;
  platformVersion: string;
  architecture: "x86" | "arm";
  bitness: "64";
  mobile: boolean;
  hardwareConcurrency: number;
  deviceMemory: number;
  screenWidth: number;
  screenHeight: number;
  devicePixelRatio: number;
  webglVendor: string;
  webglRenderer: string;
  mediaAudioInputs: number;
  mediaAudioOutputs: number;
  mediaVideoInputs: number;
}

export interface BrowserEmulationItem {
  timezoneMode: "auto_ip" | "custom";
  timezone: string;
  locale: string;
  acceptLanguage: string;
  userAgent: string;
  platform: string;
  webrtcMode: "default" | "disable_non_proxied_udp" | "disabled";
  geolocationMode: "off" | "custom";
  latitude?: number;
  longitude?: number;
  accuracy?: number;
  deviceSpoofEnabled?: boolean;
  devicePresetId?: string;
  deviceLabel?: string;
  deviceOs?: VirtualDeviceOs;
  hardwareConcurrency?: number;
  deviceMemory?: number;
  screenWidth?: number;
  screenHeight?: number;
  devicePixelRatio?: number;
  webglVendor?: string;
  webglRenderer?: string;
  canvasMode?: "noise" | "real";
  webglMode?: "noise" | "real";
  webglMetaMasked?: boolean;
  audioMode?: "noise" | "real";
  clientRectMode?: "noise" | "real";
  mediaDevicesMasked?: boolean;
  mediaAudioInputs?: number;
  mediaAudioOutputs?: number;
  mediaVideoInputs?: number;
  noiseSeed?: number;
}

export interface ManagedBrowserProfile {
  id: string;
  name: string;
  groupId: string | null;
  notes: string;
  startupUrl: string;
  browserPath: string;
  proxy: PublicBrowserProxy;
  emulation: BrowserEmulationItem;
  extensionIds: string[];
  useDefaultExtensions: boolean;
  lastOpenedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface RunningBrowserItem {
  profileId: string;
  profileName: string;
  pid: number;
  debugPort: number;
  wsEndpoint: string | null;
  localProxyPort: number | null;
  startedAt: string;
  cdpConnected: boolean;
  loadedExtensions: number;
  extensionWarning?: string;
  browserPath: string;
}

export interface BrowserExtensionItem {
  id: string;
  name: string;
  version: string;
  manifestVersion: number;
  description: string;
  path: string;
  enabledByDefault: boolean;
  createdAt: number;
}

export interface ProxyCheckResult {
  ok: boolean;
  latencyMs: number;
  ip?: string;
  country?: string;
  countryCode?: string;
  city?: string;
  timezone?: string;
  error?: string;
}

export interface GpmStatusInfo {
  gpmLogin: boolean;
  gpmAutomate: boolean;
}

export interface GpmProfileItem {
  id: string;
  name: string;
  raw_proxy?: string;
  is_running?: boolean;
  remote_debugging_port?: number;
}

export interface PlanSummary {
  id: string;
  goal: string;
  status: string;
  taskTotal?: number;
  taskCounts?: {
    success?: number;
    skipped?: number;
    failed?: number;
    blocked?: number;
    pending?: number;
  };
}

export interface PlanDetail {
  currentTask?: { goal: string } | null;
  nextTask?: { goal: string } | null;
  tasks?: Array<{ goal: string; status: string; attemptCount: number; maxAttempts: number }>;
  outbox?: Array<{ textPreview: string; attemptCount: number }>;
}

export interface PageLoopItem {
  id: string;
  status: string;
  mode: string;
  turnCount: number;
  maxTurns: number;
  epoch: number;
  goal: string;
  blockedReason?: string;
}

export interface FleetNodeItem {
  nodeId: string;
  name: string;
  status: string;
  apiBase: string;
  projects?: string[];
  ownerUid?: string | null;
}

export interface FleetDispatchItem {
  dispatchId: string;
  nodeId: string;
  status: string;
  goal: string;
}

export interface SkillItem {
  name: string;
  description?: string;
}

export interface ScheduledTaskItem {
  id: string;
  title: string;
  prompt: string;
  status: string;
  scheduled_at: number | string;
  completed_at?: number | string | null;
  repeat_minutes?: number;
  chat_url?: string | null;
  response_text?: string | null;
  screenshot_path?: string | null;
  error_message?: string | null;
}

export interface FbSalesStage {
  stage: string;
  name: string;
  goal: string;
  templates: string[];
}

export interface A2aBotItem {
  botId: string;
  name: string;
  description: string;
  capabilities: string[];
  preferredNode?: string | null;
  status: "online" | "busy" | "idle" | "offline";
  lastSeenAt?: string | null;
}

export interface A2aMessageItem {
  id: string;
  senderId: string;
  recipientId: string;
  messageType: string;
  goal: string;
  details?: string | null;
  payload?: any;
  artifacts?: any[];
  priority: number;
  status: "queued" | "in_flight" | "acked" | "failed" | "cancelled";
  leaseOwner?: string | null;
  leaseUntil?: number | null;
  attemptCount: number;
  maxAttempts: number;
  resultSummary?: string | null;
  result?: any;
  createdAt: number;
  updatedAt: number;
}

export interface A2aStats {
  queued: number;
  inFlight: number;
  acked: number;
  failed: number;
  total: number;
}

export interface FbSalesIntent {
  intentKey: string;
  name: string;
  description?: string;
  keywords: string[];
  nextStage: string;
  replyTemplate: string;
}

export interface FbSalesCommentCat {
  category: string;
  name: string;
  templates: string[];
}

export interface FbListenerStatus {
  active: boolean;
  replyCount?: number;
  lastRepliedTo?: string | null;
}

export interface PhoneRelayHealth {
  ok: boolean;
  devices: number;
  online: number;
  viewers: number;
  frames: number;
  dropped: number;
  mbps: number;
  allowPublicRegister: boolean;
  activeDeviceId: string | null;
  uptimeSec: number;
}

export interface PhoneDeviceAdminItem {
  device_id: string;
  password: string;
  name: string;
  online: boolean;
  quality: number;
  fps: number;
  screenWidth: number;
  screenHeight: number;
  orientation: string;
  lastSeenAt: number | null;
  created_at: string;
  viewers: number;
  hasKeyframe: boolean;
}

export type AiMemoryCategory = "preference" | "fact" | "rule" | "project" | "note";

export interface AiMemoryItem {
  id: string;
  category: AiMemoryCategory;
  title: string;
  content: string;
  tags: string[];
  pinned: boolean;
  source: string;
  createdAt: number;
  updatedAt: number;
}

export interface BookmarkItem {
  id: string;
  url: string;
  title: string;
  description: string;
  tags: string[];
  createdAt: number;
  updatedAt: number;
}

export interface SkillLinkItem {
  id: string;
  name: string;
  repoUrl: string;
  description: string;
  tags: string[];
  pinned: boolean;
  useCount: number;
  lastUsedAt: number | null;
  installed?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface ToolPrefItem {
  toolName: string;
  server: string;
  groupId: string | null;
  pinned: boolean;
  useCount: number;
  lastUsedAt: number | null;
  updatedAt: number;
}

export interface AccountSyncStatus {
  hasIdToken: boolean;
  lastSyncAt: string | null;
  lastSyncedUid: string | null;
  lastError: string | null;
  firestoreMirrored: boolean;
  autoInstallSkills: boolean;
  pendingAccountSwitch: { previousUid: string | null; nextUid: string } | null;
  counts: {
    memories: number;
    bookmarks: number;
    skillLinks: number;
    missingSkills: number;
    commands: number;
    toolPrefs: number;
  };
}
