import * as crypto from "node:crypto";
import type { BrowserEmulationConfig, VirtualDeviceOs, VirtualDevicePreset } from "./types";

export const VIRTUAL_DEVICE_PRESETS: VirtualDevicePreset[] = [
  // ==================== WINDOWS (12) ====================
  {
    id: "win-rtx4070-pc",
    label: "Windows 11 Desktop — RTX 4070 · 16C / 16GB · 2560×1440",
    shortLabel: "Win11 RTX 4070",
    os: "windows",
    osLabel: "Windows 11 64-bit",
    platform: "Win32",
    platformVersion: "15.0.0",
    architecture: "x86",
    bitness: "64",
    mobile: false,
    hardwareConcurrency: 16,
    deviceMemory: 16,
    screenWidth: 2560,
    screenHeight: 1440,
    devicePixelRatio: 1,
    webglVendor: "Google Inc. (NVIDIA)",
    webglRenderer: "ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Direct3D11 vs_5_0 ps_5_0, D3D11)",
    mediaAudioInputs: 2,
    mediaAudioOutputs: 2,
    mediaVideoInputs: 1,
  },
  {
    id: "win-rtx4060-laptop",
    label: "Windows 11 Gaming Laptop — RTX 4060 · 12C / 16GB · 1920×1080",
    shortLabel: "Win11 RTX 4060",
    os: "windows",
    osLabel: "Windows 11 64-bit",
    platform: "Win32",
    platformVersion: "15.0.0",
    architecture: "x86",
    bitness: "64",
    mobile: false,
    hardwareConcurrency: 12,
    deviceMemory: 16,
    screenWidth: 1920,
    screenHeight: 1080,
    devicePixelRatio: 1.25,
    webglVendor: "Google Inc. (NVIDIA)",
    webglRenderer: "ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 Laptop GPU Direct3D11 vs_5_0 ps_5_0, D3D11)",
    mediaAudioInputs: 1,
    mediaAudioOutputs: 2,
    mediaVideoInputs: 1,
  },
  {
    id: "win-rtx3070-pc",
    label: "Windows 11 Workstation — RTX 3070 · 12C / 16GB · 1920×1080",
    shortLabel: "Win11 RTX 3070",
    os: "windows",
    osLabel: "Windows 11 64-bit",
    platform: "Win32",
    platformVersion: "15.0.0",
    architecture: "x86",
    bitness: "64",
    mobile: false,
    hardwareConcurrency: 12,
    deviceMemory: 16,
    screenWidth: 1920,
    screenHeight: 1080,
    devicePixelRatio: 1,
    webglVendor: "Google Inc. (NVIDIA)",
    webglRenderer: "ANGLE (NVIDIA, NVIDIA GeForce RTX 3070 Direct3D11 vs_5_0 ps_5_0, D3D11)",
    mediaAudioInputs: 1,
    mediaAudioOutputs: 3,
    mediaVideoInputs: 1,
  },
  {
    id: "win-rtx3060-pc",
    label: "Windows 10 Desktop — RTX 3060 · 8C / 16GB · 1920×1080",
    shortLabel: "Win10 RTX 3060",
    os: "windows",
    osLabel: "Windows 10 64-bit",
    platform: "Win32",
    platformVersion: "10.0.0",
    architecture: "x86",
    bitness: "64",
    mobile: false,
    hardwareConcurrency: 8,
    deviceMemory: 16,
    screenWidth: 1920,
    screenHeight: 1080,
    devicePixelRatio: 1,
    webglVendor: "Google Inc. (NVIDIA)",
    webglRenderer: "ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)",
    mediaAudioInputs: 1,
    mediaAudioOutputs: 2,
    mediaVideoInputs: 0,
  },
  {
    id: "win-gtx1660s-pc",
    label: "Windows 10 Desktop — GTX 1660 SUPER · 6C / 8GB · 1680×1050",
    shortLabel: "Win10 GTX 1660S",
    os: "windows",
    osLabel: "Windows 10 64-bit",
    platform: "Win32",
    platformVersion: "10.0.0",
    architecture: "x86",
    bitness: "64",
    mobile: false,
    hardwareConcurrency: 6,
    deviceMemory: 8,
    screenWidth: 1680,
    screenHeight: 1050,
    devicePixelRatio: 1,
    webglVendor: "Google Inc. (NVIDIA)",
    webglRenderer: "ANGLE (NVIDIA, NVIDIA GeForce GTX 1660 SUPER Direct3D11 vs_5_0 ps_5_0, D3D11)",
    mediaAudioInputs: 1,
    mediaAudioOutputs: 1,
    mediaVideoInputs: 0,
  },
  {
    id: "win-rx7600-pc",
    label: "Windows 11 Desktop — Radeon RX 7600 · 8C / 16GB · 1920×1080",
    shortLabel: "Win11 RX 7600",
    os: "windows",
    osLabel: "Windows 11 64-bit",
    platform: "Win32",
    platformVersion: "15.0.0",
    architecture: "x86",
    bitness: "64",
    mobile: false,
    hardwareConcurrency: 8,
    deviceMemory: 16,
    screenWidth: 1920,
    screenHeight: 1080,
    devicePixelRatio: 1,
    webglVendor: "Google Inc. (AMD)",
    webglRenderer: "ANGLE (AMD, AMD Radeon RX 7600 Direct3D11 vs_5_0 ps_5_0, D3D11)",
    mediaAudioInputs: 1,
    mediaAudioOutputs: 2,
    mediaVideoInputs: 1,
  },
  {
    id: "win-rx6600-pc",
    label: "Windows 10 Desktop — Radeon RX 6600 · 6C / 8GB · 1600×900",
    shortLabel: "Win10 RX 6600",
    os: "windows",
    osLabel: "Windows 10 64-bit",
    platform: "Win32",
    platformVersion: "10.0.0",
    architecture: "x86",
    bitness: "64",
    mobile: false,
    hardwareConcurrency: 6,
    deviceMemory: 8,
    screenWidth: 1600,
    screenHeight: 900,
    devicePixelRatio: 1,
    webglVendor: "Google Inc. (AMD)",
    webglRenderer: "ANGLE (AMD, AMD Radeon RX 6600 Direct3D11 vs_5_0 ps_5_0, D3D11)",
    mediaAudioInputs: 1,
    mediaAudioOutputs: 1,
    mediaVideoInputs: 1,
  },
  {
    id: "win-dell-xps13",
    label: "Dell XPS 13 (Win 11) — Intel Iris Xe · 8C / 16GB · 1920×1200",
    shortLabel: "Dell XPS 13 IrisXe",
    os: "windows",
    osLabel: "Windows 11 64-bit",
    platform: "Win32",
    platformVersion: "15.0.0",
    architecture: "x86",
    bitness: "64",
    mobile: false,
    hardwareConcurrency: 8,
    deviceMemory: 16,
    screenWidth: 1920,
    screenHeight: 1200,
    devicePixelRatio: 1.25,
    webglVendor: "Google Inc. (Intel)",
    webglRenderer: "ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)",
    mediaAudioInputs: 2,
    mediaAudioOutputs: 2,
    mediaVideoInputs: 1,
  },
  {
    id: "win-thinkpad-t14",
    label: "Lenovo ThinkPad T14 (Win 11) — Intel UHD 770 · 8C / 8GB · 1536×864",
    shortLabel: "ThinkPad UHD 770",
    os: "windows",
    osLabel: "Windows 11 64-bit",
    platform: "Win32",
    platformVersion: "15.0.0",
    architecture: "x86",
    bitness: "64",
    mobile: false,
    hardwareConcurrency: 8,
    deviceMemory: 8,
    screenWidth: 1536,
    screenHeight: 864,
    devicePixelRatio: 1.25,
    webglVendor: "Google Inc. (Intel)",
    webglRenderer: "ANGLE (Intel, Intel(R) UHD Graphics 770 Direct3D11 vs_5_0 ps_5_0, D3D11)",
    mediaAudioInputs: 1,
    mediaAudioOutputs: 2,
    mediaVideoInputs: 1,
  },
  {
    id: "win-hp-pavilion15",
    label: "HP Pavilion 15 (Win 10) — Intel UHD 630 · 4C / 8GB · 1366×768",
    shortLabel: "HP UHD 630",
    os: "windows",
    osLabel: "Windows 10 64-bit",
    platform: "Win32",
    platformVersion: "10.0.0",
    architecture: "x86",
    bitness: "64",
    mobile: false,
    hardwareConcurrency: 4,
    deviceMemory: 8,
    screenWidth: 1366,
    screenHeight: 768,
    devicePixelRatio: 1,
    webglVendor: "Google Inc. (Intel)",
    webglRenderer: "ANGLE (Intel, Intel(R) UHD Graphics 630 Direct3D11 vs_5_0 ps_5_0, D3D11)",
    mediaAudioInputs: 1,
    mediaAudioOutputs: 1,
    mediaVideoInputs: 1,
  },
  {
    id: "win-asus-vivobook",
    label: "ASUS VivoBook (Win 11) — AMD Radeon Graphics · 6C / 8GB · 1440×900",
    shortLabel: "VivoBook Radeon",
    os: "windows",
    osLabel: "Windows 11 64-bit",
    platform: "Win32",
    platformVersion: "15.0.0",
    architecture: "x86",
    bitness: "64",
    mobile: false,
    hardwareConcurrency: 6,
    deviceMemory: 8,
    screenWidth: 1440,
    screenHeight: 900,
    devicePixelRatio: 1,
    webglVendor: "Google Inc. (AMD)",
    webglRenderer: "ANGLE (AMD, AMD Radeon(TM) Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)",
    mediaAudioInputs: 1,
    mediaAudioOutputs: 2,
    mediaVideoInputs: 1,
  },
  {
    id: "win-acer-aspire5",
    label: "Acer Aspire 5 (Win 10) — GTX 1650 · 4C / 8GB · 1280×720",
    shortLabel: "Aspire GTX 1650",
    os: "windows",
    osLabel: "Windows 10 64-bit",
    platform: "Win32",
    platformVersion: "10.0.0",
    architecture: "x86",
    bitness: "64",
    mobile: false,
    hardwareConcurrency: 4,
    deviceMemory: 8,
    screenWidth: 1280,
    screenHeight: 720,
    devicePixelRatio: 1,
    webglVendor: "Google Inc. (NVIDIA)",
    webglRenderer: "ANGLE (NVIDIA, NVIDIA GeForce GTX 1650 Direct3D11 vs_5_0 ps_5_0, D3D11)",
    mediaAudioInputs: 1,
    mediaAudioOutputs: 1,
    mediaVideoInputs: 1,
  },

  // ==================== macOS (6) ====================
  {
    id: "mac-m4-pro",
    label: "MacBook Pro 14 (macOS Sequoia) — Apple M4 Pro · 12C / 16GB · 1512×982",
    shortLabel: "Mac M4 Pro",
    os: "macos",
    osLabel: "macOS Sequoia 15",
    platform: "MacIntel",
    platformVersion: "15.1.0",
    architecture: "arm",
    bitness: "64",
    mobile: false,
    hardwareConcurrency: 12,
    deviceMemory: 16,
    screenWidth: 1512,
    screenHeight: 982,
    devicePixelRatio: 2,
    webglVendor: "Google Inc. (Apple)",
    webglRenderer: "ANGLE (Apple, ANGLE Metal Renderer: Apple M4 Pro, Unspecified Version)",
    mediaAudioInputs: 1,
    mediaAudioOutputs: 2,
    mediaVideoInputs: 1,
  },
  {
    id: "mac-m3-air",
    label: "MacBook Air 13 (macOS Sequoia) — Apple M3 · 8C / 8GB · 1440×900",
    shortLabel: "MacBook Air M3",
    os: "macos",
    osLabel: "macOS Sequoia 15",
    platform: "MacIntel",
    platformVersion: "15.0.0",
    architecture: "arm",
    bitness: "64",
    mobile: false,
    hardwareConcurrency: 8,
    deviceMemory: 8,
    screenWidth: 1440,
    screenHeight: 900,
    devicePixelRatio: 2,
    webglVendor: "Google Inc. (Apple)",
    webglRenderer: "ANGLE (Apple, ANGLE Metal Renderer: Apple M3, Unspecified Version)",
    mediaAudioInputs: 1,
    mediaAudioOutputs: 1,
    mediaVideoInputs: 1,
  },
  {
    id: "mac-m3-pro",
    label: "MacBook Pro 16 (macOS Sonoma) — Apple M3 Pro · 12C / 16GB · 1728×1117",
    shortLabel: "Mac M3 Pro",
    os: "macos",
    osLabel: "macOS Sonoma 14",
    platform: "MacIntel",
    platformVersion: "14.6.1",
    architecture: "arm",
    bitness: "64",
    mobile: false,
    hardwareConcurrency: 12,
    deviceMemory: 16,
    screenWidth: 1728,
    screenHeight: 1117,
    devicePixelRatio: 2,
    webglVendor: "Google Inc. (Apple)",
    webglRenderer: "ANGLE (Apple, ANGLE Metal Renderer: Apple M3 Pro, Unspecified Version)",
    mediaAudioInputs: 2,
    mediaAudioOutputs: 2,
    mediaVideoInputs: 1,
  },
  {
    id: "mac-m2-air",
    label: "MacBook Air 15 (macOS Sonoma) — Apple M2 · 8C / 8GB · 1440×900",
    shortLabel: "MacBook Air M2",
    os: "macos",
    osLabel: "macOS Sonoma 14",
    platform: "MacIntel",
    platformVersion: "14.5.0",
    architecture: "arm",
    bitness: "64",
    mobile: false,
    hardwareConcurrency: 8,
    deviceMemory: 8,
    screenWidth: 1440,
    screenHeight: 900,
    devicePixelRatio: 2,
    webglVendor: "Google Inc. (Apple)",
    webglRenderer: "ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)",
    mediaAudioInputs: 1,
    mediaAudioOutputs: 2,
    mediaVideoInputs: 1,
  },
  {
    id: "mac-m1-pro",
    label: "MacBook Pro 14 (macOS Ventura) — Apple M1 Pro · 10C / 16GB · 1512×982",
    shortLabel: "Mac M1 Pro",
    os: "macos",
    osLabel: "macOS Ventura 13",
    platform: "MacIntel",
    platformVersion: "13.6.0",
    architecture: "arm",
    bitness: "64",
    mobile: false,
    hardwareConcurrency: 10,
    deviceMemory: 16,
    screenWidth: 1512,
    screenHeight: 982,
    devicePixelRatio: 2,
    webglVendor: "Google Inc. (Apple)",
    webglRenderer: "ANGLE (Apple, ANGLE Metal Renderer: Apple M1 Pro, Unspecified Version)",
    mediaAudioInputs: 1,
    mediaAudioOutputs: 2,
    mediaVideoInputs: 1,
  },
  {
    id: "mac-intel-mbp16",
    label: "MacBook Pro 16 Intel (macOS Ventura) — Radeon Pro 5500M · 8C / 16GB · 1792×1120",
    shortLabel: "Mac Intel 5500M",
    os: "macos",
    osLabel: "macOS Ventura 13",
    platform: "MacIntel",
    platformVersion: "13.5.0",
    architecture: "x86",
    bitness: "64",
    mobile: false,
    hardwareConcurrency: 8,
    deviceMemory: 16,
    screenWidth: 1792,
    screenHeight: 1120,
    devicePixelRatio: 2,
    webglVendor: "Google Inc. (ATI Technologies Inc.)",
    webglRenderer: "ANGLE (ATI Technologies Inc., AMD Radeon Pro 5500M OpenGL Engine, OpenGL 4.1)",
    mediaAudioInputs: 1,
    mediaAudioOutputs: 2,
    mediaVideoInputs: 1,
  },

  // ==================== LINUX (4) ====================
  {
    id: "linux-ubuntu-rtx3070",
    label: "Ubuntu 24.04 Desktop — NVIDIA RTX 3070 · 12C / 16GB · 2560×1440",
    shortLabel: "Ubuntu RTX 3070",
    os: "linux",
    osLabel: "Ubuntu 24.04 64-bit",
    platform: "Linux x86_64",
    platformVersion: "6.8.0",
    architecture: "x86",
    bitness: "64",
    mobile: false,
    hardwareConcurrency: 12,
    deviceMemory: 16,
    screenWidth: 2560,
    screenHeight: 1440,
    devicePixelRatio: 1,
    webglVendor: "Google Inc. (NVIDIA Corporation)",
    webglRenderer: "ANGLE (NVIDIA Corporation, NVIDIA GeForce RTX 3070/PCIe/SSE2, OpenGL 4.5.0)",
    mediaAudioInputs: 1,
    mediaAudioOutputs: 2,
    mediaVideoInputs: 0,
  },
  {
    id: "linux-ubuntu-intel-xe",
    label: "Ubuntu 24.04 Laptop — Mesa Intel Xe · 8C / 8GB · 1920×1080",
    shortLabel: "Ubuntu Intel Xe",
    os: "linux",
    osLabel: "Ubuntu 24.04 64-bit",
    platform: "Linux x86_64",
    platformVersion: "6.8.0",
    architecture: "x86",
    bitness: "64",
    mobile: false,
    hardwareConcurrency: 8,
    deviceMemory: 8,
    screenWidth: 1920,
    screenHeight: 1080,
    devicePixelRatio: 1,
    webglVendor: "Google Inc. (Intel)",
    webglRenderer: "ANGLE (Intel, Mesa Intel(R) Xe Graphics (TGL GT2), OpenGL 4.6)",
    mediaAudioInputs: 1,
    mediaAudioOutputs: 2,
    mediaVideoInputs: 1,
  },
  {
    id: "linux-fedora-amd-rx6700",
    label: "Fedora 40 Desktop — AMD RX 6700 XT · 8C / 16GB · 1920×1080",
    shortLabel: "Fedora RX 6700XT",
    os: "linux",
    osLabel: "Fedora 40 64-bit",
    platform: "Linux x86_64",
    platformVersion: "6.9.0",
    architecture: "x86",
    bitness: "64",
    mobile: false,
    hardwareConcurrency: 8,
    deviceMemory: 16,
    screenWidth: 1920,
    screenHeight: 1080,
    devicePixelRatio: 1,
    webglVendor: "Google Inc. (AMD)",
    webglRenderer: "ANGLE (AMD, AMD Radeon RX 6700 XT (radeonsi, navi22, LLVM 17.0.6), OpenGL 4.6)",
    mediaAudioInputs: 1,
    mediaAudioOutputs: 2,
    mediaVideoInputs: 0,
  },
  {
    id: "linux-debian-uhd770",
    label: "Debian 12 Workstation — Mesa UHD 770 · 4C / 8GB · 1600×900",
    shortLabel: "Debian UHD 770",
    os: "linux",
    osLabel: "Debian 12 64-bit",
    platform: "Linux x86_64",
    platformVersion: "6.1.0",
    architecture: "x86",
    bitness: "64",
    mobile: false,
    hardwareConcurrency: 4,
    deviceMemory: 8,
    screenWidth: 1600,
    screenHeight: 900,
    devicePixelRatio: 1,
    webglVendor: "Google Inc. (Intel)",
    webglRenderer: "ANGLE (Intel, Mesa Intel(R) UHD Graphics 770 (ADL-S GT1), OpenGL 4.6)",
    mediaAudioInputs: 0,
    mediaAudioOutputs: 1,
    mediaVideoInputs: 0,
  },

  // ==================== ANDROID (2) ====================
  {
    id: "android-s24-ultra",
    label: "Samsung Galaxy S24 Ultra (Android 14) — Adreno 750 · 8C / 12GB · 412×915",
    shortLabel: "Galaxy S24 Ultra",
    os: "android",
    osLabel: "Android 14",
    platform: "Linux armv81",
    platformVersion: "14.0.0",
    architecture: "arm",
    bitness: "64",
    mobile: true,
    hardwareConcurrency: 8,
    deviceMemory: 8,
    screenWidth: 412,
    screenHeight: 915,
    devicePixelRatio: 3,
    webglVendor: "Qualcomm",
    webglRenderer: "Adreno (TM) 750",
    mediaAudioInputs: 2,
    mediaAudioOutputs: 2,
    mediaVideoInputs: 2,
  },
  {
    id: "android-pixel-8",
    label: "Google Pixel 8 (Android 14) — Mali-G715 · 8C / 8GB · 412×915",
    shortLabel: "Google Pixel 8",
    os: "android",
    osLabel: "Android 14",
    platform: "Linux armv81",
    platformVersion: "14.0.0",
    architecture: "arm",
    bitness: "64",
    mobile: true,
    hardwareConcurrency: 8,
    deviceMemory: 8,
    screenWidth: 412,
    screenHeight: 915,
    devicePixelRatio: 2.625,
    webglVendor: "ARM",
    webglRenderer: "Mali-G715",
    mediaAudioInputs: 2,
    mediaAudioOutputs: 2,
    mediaVideoInputs: 2,
  },
];

export function listVirtualDevicePresets(os?: VirtualDeviceOs): VirtualDevicePreset[] {
  if (!os) return VIRTUAL_DEVICE_PRESETS;
  return VIRTUAL_DEVICE_PRESETS.filter((d) => d.os === os);
}

export function getVirtualDevicePreset(id?: string | null): VirtualDevicePreset | undefined {
  if (!id) return undefined;
  return VIRTUAL_DEVICE_PRESETS.find((d) => d.id === id);
}

export function extractChromeMajor(chromeVersion?: string | null, userAgent?: string | null): string {
  const fromVer = (chromeVersion || "").match(/^(\d+)/)?.[1];
  if (fromVer) return fromVer;
  const fromUa = (userAgent || "").match(/Chrome\/(\d+)/)?.[1];
  if (fromUa) return fromUa;
  return "142";
}

export function buildUserAgentForDevice(preset: VirtualDevicePreset, chromeMajor = "142"): string {
  if (preset.os === "macos") {
    return `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeMajor}.0.0.0 Safari/537.36`;
  }
  if (preset.os === "linux") {
    return `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeMajor}.0.0.0 Safari/537.36`;
  }
  if (preset.os === "android") {
    const model = preset.id === "android-s24-ultra" ? "SM-S928B" : "Pixel 8";
    return `Mozilla/5.0 (Linux; Android 14; ${model}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeMajor}.0.0.0 Mobile Safari/537.36`;
  }
  return `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeMajor}.0.0.0 Safari/537.36`;
}

export function buildUserAgentMetadataForDevice(
  emulation: BrowserEmulationConfig,
  chromeVersion?: string | null,
): Record<string, unknown> {
  const preset = getVirtualDevicePreset(emulation.devicePresetId);
  const major = extractChromeMajor(chromeVersion, emulation.userAgent);
  const fullVersion = chromeVersion && /^\d+\.\d+/.test(chromeVersion) ? chromeVersion : `${major}.0.0.0`;

  const osMap: Record<VirtualDeviceOs, { platform: string; platformVersion: string; arch: string; mobile: boolean; model: string }> = {
    windows: {
      platform: "Windows",
      platformVersion: preset?.platformVersion ?? "15.0.0",
      arch: "x86",
      mobile: false,
      model: "",
    },
    macos: {
      platform: "macOS",
      platformVersion: preset?.platformVersion ?? "14.6.1",
      arch: preset?.architecture ?? "arm",
      mobile: false,
      model: "",
    },
    linux: {
      platform: "Linux",
      platformVersion: preset?.platformVersion ?? "6.8.0",
      arch: "x86",
      mobile: false,
      model: "",
    },
    android: {
      platform: "Android",
      platformVersion: preset?.platformVersion ?? "14.0.0",
      arch: "arm",
      mobile: true,
      model: preset?.id === "android-s24-ultra" ? "SM-S928B" : "Pixel 8",
    },
  };

  const info = osMap[emulation.deviceOs] ?? osMap.windows;
  return {
    brands: [
      { brand: "Not A(Brand", version: "99" },
      { brand: "Google Chrome", version: major },
      { brand: "Chromium", version: major },
    ],
    fullVersionList: [
      { brand: "Not A(Brand", version: "99.0.0.0" },
      { brand: "Google Chrome", version: fullVersion },
      { brand: "Chromium", version: fullVersion },
    ],
    fullVersion,
    platform: info.platform,
    platformVersion: info.platformVersion,
    architecture: info.arch,
    model: info.model,
    mobile: info.mobile,
    bitness: "64",
    wow64: false,
  };
}

export function generateUniqueNoiseSeed(existingSeeds: Iterable<number>): number {
  const used = new Set(existingSeeds);
  for (let i = 0; i < 40; i++) {
    const candidate = crypto.randomInt(100000, 2147483000);
    if (!used.has(candidate)) return candidate;
  }
  return crypto.randomInt(100000, 2147483000);
}

/**
 * Picks a virtual device preset avoiding duplicates against existing profiles,
 * mirroring GPMLogin's anti-collision hardware selection.
 */
export function pickUniqueVirtualDevice(options?: {
  os?: VirtualDeviceOs;
  presetId?: string;
  existingEmulations?: Array<Partial<BrowserEmulationConfig>>;
  chromeVersion?: string | null;
}): {
  preset: VirtualDevicePreset;
  emulation: Partial<BrowserEmulationConfig>;
} {
  const existing = options?.existingEmulations ?? [];
  const usedSeeds = existing
    .map((e) => Number(e.noiseSeed ?? 0))
    .filter((n) => Number.isFinite(n) && n > 0);

  let preset = options?.presetId ? getVirtualDevicePreset(options.presetId) : undefined;
  if (!preset) {
    const pool = listVirtualDevicePresets(options?.os);
    const candidates = pool.length > 0 ? pool : VIRTUAL_DEVICE_PRESETS;
    const usedPresetIds = new Set(existing.map((e) => e.devicePresetId).filter(Boolean));
    const recentRenderers = new Set(existing.slice(0, 12).map((e) => e.webglRenderer).filter(Boolean));

    const freshBoth = candidates.filter((p) => !usedPresetIds.has(p.id) && !recentRenderers.has(p.webglRenderer));
    const freshPreset = candidates.filter((p) => !usedPresetIds.has(p.id));
    const chosenPool = freshBoth.length > 0 ? freshBoth : freshPreset.length > 0 ? freshPreset : candidates;
    preset = chosenPool[crypto.randomInt(0, chosenPool.length)]!;
  }

  const noiseSeed = generateUniqueNoiseSeed(usedSeeds);
  const major = extractChromeMajor(options?.chromeVersion, undefined);

  return {
    preset,
    emulation: {
      deviceSpoofEnabled: true,
      devicePresetId: preset.id,
      deviceLabel: preset.shortLabel,
      deviceOs: preset.os,
      platform: preset.platform,
      userAgent: buildUserAgentForDevice(preset, major),
      hardwareConcurrency: preset.hardwareConcurrency,
      deviceMemory: preset.deviceMemory,
      screenWidth: preset.screenWidth,
      screenHeight: preset.screenHeight,
      devicePixelRatio: preset.devicePixelRatio,
      webglVendor: preset.webglVendor,
      webglRenderer: preset.webglRenderer,
      canvasMode: "noise",
      webglMode: "noise",
      webglMetaMasked: true,
      audioMode: "noise",
      clientRectMode: "noise",
      mediaDevicesMasked: true,
      mediaAudioInputs: preset.mediaAudioInputs,
      mediaAudioOutputs: preset.mediaAudioOutputs,
      mediaVideoInputs: preset.mediaVideoInputs,
      noiseSeed,
    },
  };
}

/**
 * Generates a deterministic pre-document IIFE injected via CDP Page.addScriptToEvaluateOnNewDocument.
 * Isolates hardware fingerprint (Navigator, Screen, Canvas, WebGL, AudioContext, ClientRects, MediaDevices)
 * per profile via `noiseSeed` and Virtual Device preset.
 */
export function buildDeviceFingerprintInjectionScript(emulation: BrowserEmulationConfig): string {
  const preset = getVirtualDevicePreset(emulation.devicePresetId);
  const safeConfig = JSON.stringify({
    platform: emulation.platform || preset?.platform || "Win32",
    hardwareConcurrency: emulation.hardwareConcurrency || 8,
    deviceMemory: emulation.deviceMemory || 8,
    mobile: Boolean(preset?.mobile),
    screenWidth: emulation.screenWidth || 1920,
    screenHeight: emulation.screenHeight || 1080,
    devicePixelRatio: emulation.devicePixelRatio || 1,
    canvasMode: emulation.canvasMode,
    clientRectMode: emulation.clientRectMode,
    webglMode: emulation.webglMode,
    webglMetaMasked: emulation.webglMetaMasked,
    webglVendor: emulation.webglVendor || "Google Inc. (NVIDIA)",
    webglRenderer:
      emulation.webglRenderer || "ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 Direct3D11 vs_5_0 ps_5_0, D3D11)",
    audioMode: emulation.audioMode,
    mediaDevicesMasked: emulation.mediaDevicesMasked,
    mediaAudioInputs: emulation.mediaAudioInputs ?? 1,
    mediaAudioOutputs: emulation.mediaAudioOutputs ?? 2,
    mediaVideoInputs: emulation.mediaVideoInputs ?? 1,
    webrtcMode: emulation.webrtcMode,
    noiseSeed: emulation.noiseSeed || 135792468,
  });

  return `(() => {
    if (window.__OTTER_DEVICE_FP_APPLIED__) return;
    Object.defineProperty(window, '__OTTER_DEVICE_FP_APPLIED__', { value: true, enumerable: false });

    const cfg = ${safeConfig};

    function createRng(seed) {
      let a = seed >>> 0;
      return function() {
        a |= 0;
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    }

    function randomHex(rng, len) {
      let out = '';
      for (let i = 0; i < len; i++) {
        out += Math.floor(rng() * 16).toString(16);
      }
      return out;
    }

    const origToString = Function.prototype.toString;
    const maskedFns = new WeakMap();
    const proxyToString = function toString() {
      if (maskedFns.has(this)) return maskedFns.get(this);
      return origToString.call(this);
    };
    maskedFns.set(proxyToString, 'function toString() { [native code] }');
    try {
      Object.defineProperty(Function.prototype, 'toString', {
        value: proxyToString,
        configurable: true,
        writable: true,
      });
    } catch {}

    function maskFn(fn, name) {
      maskedFns.set(fn, 'function ' + (name || fn.name || '') + '() { [native code] }');
      return fn;
    }

    function defineGetter(obj, prop, getter) {
      if (!obj) return;
      try {
        Object.defineProperty(obj, prop, {
          get: maskFn(getter, 'get ' + prop),
          configurable: true,
        });
      } catch {}
    }

    // 1. Navigator hardware properties & hide webdriver
    const navProto = Object.getPrototypeOf(navigator);
    defineGetter(navProto, 'webdriver', () => false);
    defineGetter(navProto, 'platform', () => cfg.platform);
    defineGetter(navProto, 'hardwareConcurrency', () => cfg.hardwareConcurrency);
    defineGetter(navProto, 'deviceMemory', () => cfg.deviceMemory);
    if (cfg.mobile) {
      defineGetter(navProto, 'maxTouchPoints', () => 5);
    }

    // 2. Screen dimensions & DPR
    const screenProto = Object.getPrototypeOf(screen);
    defineGetter(screenProto, 'width', () => cfg.screenWidth);
    defineGetter(screenProto, 'height', () => cfg.screenHeight);
    defineGetter(screenProto, 'availWidth', () => cfg.screenWidth);
    defineGetter(screenProto, 'availHeight', () => cfg.mobile ? cfg.screenHeight : Math.max(400, cfg.screenHeight - 40));
    defineGetter(screenProto, 'colorDepth', () => 24);
    defineGetter(screenProto, 'pixelDepth', () => 24);
    defineGetter(window, 'devicePixelRatio', () => cfg.devicePixelRatio);

    // 3. Canvas 2D deterministic noise
    if (cfg.canvasMode === 'noise') {
      const rng = createRng(cfg.noiseSeed ^ 0x51a7b3);
      const rShift = (Math.floor(rng() * 5) - 2) || 1;
      const gShift = (Math.floor(rng() * 5) - 2) || -1;
      const bShift = (Math.floor(rng() * 5) - 2) || 1;
      const stride = 11 + Math.floor(rng() * 19);

      function perturbImageData(imageData) {
        const data = imageData.data;
        if (!data || data.length < 4) return;
        for (let i = 0; i < data.length; i += 4 * stride) {
          if (data[i + 3] > 0) {
            data[i] = Math.max(0, Math.min(255, data[i] + rShift));
            data[i + 1] = Math.max(0, Math.min(255, data[i + 1] + gShift));
            data[i + 2] = Math.max(0, Math.min(255, data[i + 2] + bShift));
          }
        }
      }

      const origGetImageData = CanvasRenderingContext2D.prototype.getImageData;
      CanvasRenderingContext2D.prototype.getImageData = maskFn(function getImageData() {
        const img = origGetImageData.apply(this, arguments);
        try { perturbImageData(img); } catch {}
        return img;
      }, 'getImageData');

      const origToDataURL = HTMLCanvasElement.prototype.toDataURL;
      HTMLCanvasElement.prototype.toDataURL = maskFn(function toDataURL() {
        try {
          if (this.width > 0 && this.height > 0 && this.width <= 4096 && this.height <= 4096) {
            const ctx = this.getContext('2d');
            if (ctx) {
              const clone = document.createElement('canvas');
              clone.width = this.width;
              clone.height = this.height;
              const cctx = clone.getContext('2d');
              if (cctx) {
                cctx.drawImage(this, 0, 0);
                const img = origGetImageData.call(cctx, 0, 0, clone.width, clone.height);
                perturbImageData(img);
                cctx.putImageData(img, 0, 0);
                return origToDataURL.apply(clone, arguments);
              }
            }
          }
        } catch {}
        return origToDataURL.apply(this, arguments);
      }, 'toDataURL');

      const origToBlob = HTMLCanvasElement.prototype.toBlob;
      HTMLCanvasElement.prototype.toBlob = maskFn(function toBlob(callback, type, quality) {
        try {
          if (this.width > 0 && this.height > 0 && this.width <= 4096 && this.height <= 4096) {
            const ctx = this.getContext('2d');
            if (ctx) {
              const clone = document.createElement('canvas');
              clone.width = this.width;
              clone.height = this.height;
              const cctx = clone.getContext('2d');
              if (cctx) {
                cctx.drawImage(this, 0, 0);
                const img = origGetImageData.call(cctx, 0, 0, clone.width, clone.height);
                perturbImageData(img);
                cctx.putImageData(img, 0, 0);
                return origToBlob.call(clone, callback, type, quality);
              }
            }
          }
        } catch {}
        return origToBlob.apply(this, arguments);
      }, 'toBlob');
    }

    // 4. ClientRects deterministic sub-pixel noise
    if (cfg.clientRectMode === 'noise') {
      const rectRng = createRng(cfg.noiseSeed ^ 0x4a3c2d1f);
      const dx = (rectRng() - 0.5) * 0.004;
      const dy = (rectRng() - 0.5) * 0.004;

      function tweakRect(rect) {
        if (!rect) return rect;
        try {
          return new DOMRect(rect.x + dx, rect.y + dy, rect.width + dx, rect.height + dy);
        } catch {
          return rect;
        }
      }

      if (window.Element && Element.prototype) {
        const origGetBCR = Element.prototype.getBoundingClientRect;
        Element.prototype.getBoundingClientRect = maskFn(function getBoundingClientRect() {
          return tweakRect(origGetBCR.apply(this, arguments));
        }, 'getBoundingClientRect');

        const origGetCRs = Element.prototype.getClientRects;
        Element.prototype.getClientRects = maskFn(function getClientRects() {
          const list = origGetCRs.apply(this, arguments);
          const rects = [];
          for (let i = 0; i < list.length; i++) rects.push(tweakRect(list[i]));
          const fakeList = Object.create(
            typeof DOMRectList !== 'undefined' ? DOMRectList.prototype : Array.prototype
          );
          for (let i = 0; i < rects.length; i++) {
            Object.defineProperty(fakeList, i, { value: rects[i], enumerable: true });
          }
          Object.defineProperty(fakeList, 'length', { value: rects.length });
          fakeList.item = function(idx) { return rects[idx] || null; };
          fakeList[Symbol.iterator] = function*() {
            for (let i = 0; i < rects.length; i++) yield rects[i];
          };
          return fakeList;
        }, 'getClientRects');
      }

      if (window.Range && Range.prototype) {
        const origRangeBCR = Range.prototype.getBoundingClientRect;
        Range.prototype.getBoundingClientRect = maskFn(function getBoundingClientRect() {
          return tweakRect(origRangeBCR.apply(this, arguments));
        }, 'getBoundingClientRect');
      }
    }

    // 5. WebGL Metadata Masking & Image Noise
    if (cfg.webglMetaMasked || cfg.webglMode === 'noise') {
      const glRng = createRng(cfg.noiseSeed ^ 0x9e3779b9);
      const glDelta = (Math.floor(glRng() * 3) + 1) * (glRng() > 0.5 ? 1 : -1);

      function patchWebGL(proto) {
        if (!proto) return;
        if (cfg.webglMetaMasked) {
          const origGetParameter = proto.getParameter;
          proto.getParameter = maskFn(function getParameter(param) {
            if (param === 37445) return cfg.webglVendor;
            if (param === 37446) return cfg.webglRenderer;
            return origGetParameter.apply(this, arguments);
          }, 'getParameter');
        }

        if (cfg.webglMode === 'noise') {
          const origReadPixels = proto.readPixels;
          proto.readPixels = maskFn(function readPixels() {
            const result = origReadPixels.apply(this, arguments);
            try {
              const pixels = arguments[6];
              if (pixels && pixels.length >= 16 && pixels instanceof Uint8Array) {
                pixels[0] = Math.max(0, Math.min(255, pixels[0] + glDelta));
              }
            } catch {}
            return result;
          }, 'readPixels');
        }
      }

      patchWebGL(window.WebGLRenderingContext && WebGLRenderingContext.prototype);
      patchWebGL(window.WebGL2RenderingContext && WebGL2RenderingContext.prototype);
    }

    // 6. AudioContext deterministic micro-noise
    if (cfg.audioMode === 'noise' && window.AudioBuffer && AudioBuffer.prototype) {
      const audioRng = createRng(cfg.noiseSeed ^ 0x1b873593);
      const microOffset = ((audioRng() - 0.5) || 0.25) * 1e-5;
      const origGetChannelData = AudioBuffer.prototype.getChannelData;
      const patchedBuffers = new WeakSet();

      AudioBuffer.prototype.getChannelData = maskFn(function getChannelData() {
        const arr = origGetChannelData.apply(this, arguments);
        try {
          if (arr && arr.length > 0 && !patchedBuffers.has(arr)) {
            patchedBuffers.add(arr);
            for (let i = 0; i < arr.length; i += 97) {
              arr[i] = arr[i] + microOffset;
            }
          }
        } catch {}
        return arr;
      }, 'getChannelData');
    }

    // 7. Media Devices Masking
    if (cfg.mediaDevicesMasked && navigator.mediaDevices) {
      const mdRng = createRng(cfg.noiseSeed ^ 0x7f4a7c15);
      const fakeDevices = [];
      const addDevs = (kind, count) => {
        for (let i = 0; i < count; i++) {
          const deviceId = i === 0 ? 'default' : randomHex(mdRng, 64);
          const groupId = randomHex(mdRng, 64);
          fakeDevices.push({
            deviceId,
            kind,
            label: '',
            groupId,
            toJSON() { return { deviceId, kind, label: '', groupId }; },
          });
        }
      };
      addDevs('audioinput', Math.max(0, cfg.mediaAudioInputs || 0));
      addDevs('audiooutput', Math.max(0, cfg.mediaAudioOutputs || 0));
      addDevs('videoinput', Math.max(0, cfg.mediaVideoInputs || 0));

      const mdProto = Object.getPrototypeOf(navigator.mediaDevices);
      if (mdProto) {
        mdProto.enumerateDevices = maskFn(function enumerateDevices() {
          return Promise.resolve(fakeDevices.map((d) => ({ ...d })));
        }, 'enumerateDevices');
      }
    }

    // 8. WebRTC Hard Disable mode
    if (cfg.webrtcMode === 'disabled') {
      const blocked = maskFn(function RTCPeerConnection() {
        throw new DOMException('WebRTC is disabled by profile policy', 'NotAllowedError');
      }, 'RTCPeerConnection');
      try {
        Object.defineProperty(window, 'RTCPeerConnection', { value: blocked, configurable: true });
        Object.defineProperty(window, 'webkitRTCPeerConnection', { value: blocked, configurable: true });
      } catch {}
    }
  })();`;
}
