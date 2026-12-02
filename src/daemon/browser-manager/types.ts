export type BrowserProxyType = "none" | "http" | "https" | "socks5";
export type VirtualDeviceOs = "windows" | "macos" | "linux" | "android";

export interface VirtualDevicePreset {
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

export interface BrowserProxyConfig {
  type: BrowserProxyType;
  host: string;
  port: number;
  username: string;
  password: string;
  allowInsecureTls?: boolean;
}

export interface PublicBrowserProxyConfig {
  type: BrowserProxyType;
  host: string;
  port: number;
  username: string;
  hasPassword: boolean;
  allowInsecureTls?: boolean;
  summary: string;
}

export interface BrowserEmulationConfig {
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
  // Virtual Device / Machine Fingerprint Isolation (GPMLogin-style)
  deviceSpoofEnabled: boolean;
  devicePresetId: string;
  deviceLabel: string;
  deviceOs: VirtualDeviceOs;
  hardwareConcurrency: number;
  deviceMemory: number;
  screenWidth: number;
  screenHeight: number;
  devicePixelRatio: number;
  webglVendor: string;
  webglRenderer: string;
  canvasMode: "noise" | "real";
  webglMode: "noise" | "real";
  webglMetaMasked: boolean;
  audioMode: "noise" | "real";
  clientRectMode: "noise" | "real";
  mediaDevicesMasked: boolean;
  mediaAudioInputs: number;
  mediaAudioOutputs: number;
  mediaVideoInputs: number;
  noiseSeed: number;
}

export interface BrowserGroup {
  id: string;
  name: string;
  color: string;
  sortOrder: number;
  createdAt: number;
}

export interface BrowserProfile {
  id: string;
  name: string;
  groupId: string | null;
  notes: string;
  startupUrl: string;
  browserPath: string;
  proxy: BrowserProxyConfig;
  emulation: BrowserEmulationConfig;
  extensionIds: string[];
  useDefaultExtensions: boolean;
  lastOpenedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface PublicBrowserProfile extends Omit<BrowserProfile, "proxy"> {
  proxy: PublicBrowserProxyConfig;
}

export interface BrowserExtension {
  id: string;
  name: string;
  version: string;
  manifestVersion: number;
  description: string;
  path: string;
  enabledByDefault: boolean;
  createdAt: number;
}

export interface DetectedBrowser {
  id: string;
  name: string;
  path: string;
  version: string | null;
  isChrome137Plus: boolean;
}

export interface WorkArea {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DisplayInfo {
  id: number;
  label: string;
  isPrimary: boolean;
  workArea: WorkArea;
}

export interface WindowRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface ArrangeWindowsOptions {
  mode: "auto" | "grid" | "cascade";
  cols?: number;
  rows?: number;
  gap?: number;
  padding?: number;
  displayId?: number;
  profileIds?: string[];
}

export interface RunningBrowserInfo {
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
