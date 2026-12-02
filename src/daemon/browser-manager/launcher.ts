import * as fs from "node:fs";
import * as net from "node:net";
import * as path from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { cdpBridge } from "../cdp-bridge";
import { getSettings } from "../settings";
import { detectBrowserVersionFromPath, detectInstalledBrowsers, isBrandedChrome137Plus } from "./browser-detector";
import { BrowserCdpSession } from "./cdp-session";
import { checkProxyConnectivity, LocalProxyBridge } from "./proxy-bridge";
import { getProfile, getProfilesRootDir, listExtensions, touchProfileOpened } from "./store";
import {
  buildUserAgentForDevice,
  extractChromeMajor,
  getVirtualDevicePreset,
} from "./virtual-devices";
import type {
  ArrangeWindowsOptions,
  BrowserExtension,
  BrowserProfile,
  RunningBrowserInfo,
  WindowRect,
} from "./types";
import { computeWindowLayout, resolveWorkArea } from "./window-arranger";

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = addr && typeof addr === "object" ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

function validateStartupUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error(`Startup URL không hợp lệ: ${trimmed}`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Chỉ hỗ trợ URL http(s), từ chối: ${parsed.protocol}`);
  }
  return candidate;
}

/**
 * Clears Chromium's dirty-exit restore bar (`exit_type: "Normal"`, `exited_cleanly: true`)
 * and sets a recognizable window/profile display name in `Default/Preferences` and `Local State`.
 */
export function prepareProfileChromeIdentity(userDataDir: string, profileName: string): void {
  const displayName = `Otter | ${profileName}`;
  const defaultDir = path.join(userDataDir, "Default");
  fs.mkdirSync(defaultDir, { recursive: true });

  const prefPath = path.join(defaultDir, "Preferences");
  let prefs: Record<string, any> = {};
  if (fs.existsSync(prefPath)) {
    try {
      prefs = JSON.parse(fs.readFileSync(prefPath, "utf8"));
    } catch {
      prefs = {};
    }
  }

  const existingProfile =
    prefs.profile && typeof prefs.profile === "object" ? (prefs.profile as Record<string, any>) : {};
  prefs.profile = {
    ...existingProfile,
    name: displayName,
    using_default_name: false,
    exit_type: "Normal",
    exited_cleanly: true,
  };
  fs.writeFileSync(prefPath, JSON.stringify(prefs), "utf8");

  const localStatePath = path.join(userDataDir, "Local State");
  let localState: Record<string, any> = {};
  if (fs.existsSync(localStatePath)) {
    try {
      localState = JSON.parse(fs.readFileSync(localStatePath, "utf8"));
    } catch {
      localState = {};
    }
  }

  const lsProfile =
    localState.profile && typeof localState.profile === "object"
      ? (localState.profile as Record<string, any>)
      : {};
  const infoCache =
    lsProfile.info_cache && typeof lsProfile.info_cache === "object"
      ? (lsProfile.info_cache as Record<string, any>)
      : {};
  const defaultCache =
    infoCache.Default && typeof infoCache.Default === "object"
      ? (infoCache.Default as Record<string, any>)
      : {};

  infoCache.Default = {
    ...defaultCache,
    name: displayName,
    shortcut_name: displayName,
    is_using_default_name: false,
  };
  lsProfile.info_cache = infoCache;
  localState.profile = lsProfile;
  fs.writeFileSync(localStatePath, JSON.stringify(localState), "utf8");
}

interface RunningBrowserInstance {
  profile: BrowserProfile;
  process: ChildProcess;
  cdp: BrowserCdpSession;
  proxyBridge: LocalProxyBridge | null;
  info: RunningBrowserInfo;
}

export class BrowserProfileLauncher {
  private running = new Map<string, RunningBrowserInstance>();

  getRunningList(): RunningBrowserInfo[] {
    return Array.from(this.running.values()).map((inst) => ({ ...inst.info }));
  }

  isRunning(profileId: string): boolean {
    return this.running.has(profileId);
  }

  private resolveBrowserBinary(profile: BrowserProfile): string {
    const settingsPath = (() => {
      try {
        return getSettings().browserPath?.trim() || "";
      } catch {
        return "";
      }
    })();
    const explicit = profile.browserPath?.trim() || settingsPath;
    if (explicit && fs.existsSync(explicit)) {
      return explicit;
    }
    const detected = detectInstalledBrowsers();
    if (detected.length > 0) {
      return detected[0]!.path;
    }
    throw new Error("Không tìm thấy trình duyệt Chrome/Chromium/Edge/Brave trên máy.");
  }

  private resolveExtensionPaths(profile: BrowserProfile, allExtensions: BrowserExtension[]): string[] {
    const selectedIds = new Set(profile.extensionIds);
    if (profile.useDefaultExtensions) {
      for (const ext of allExtensions) {
        if (ext.enabledByDefault) selectedIds.add(ext.id);
      }
    }
    const paths: string[] = [];
    for (const ext of allExtensions) {
      if (selectedIds.has(ext.id) && fs.existsSync(path.join(ext.path, "manifest.json"))) {
        paths.push(ext.path);
      }
    }
    return paths;
  }

  async startProfile(
    profileId: string,
    options?: {
      initialRect?: WindowRect;
      setAsActiveTarget?: boolean;
      startupUrlOverride?: string;
    },
  ): Promise<RunningBrowserInfo> {
    const existing = this.running.get(profileId);
    if (existing) {
      await existing.cdp.bringToFront().catch(() => {});
      if (options?.setAsActiveTarget) {
        this.applyAsActiveCdpTarget(existing.info);
      }
      return { ...existing.info };
    }

    const profile = getProfile(profileId);
    if (!profile) {
      throw new Error(`Không tìm thấy profile ${profileId}`);
    }

    if (
      process.platform === "linux" &&
      !process.env.DISPLAY &&
      !process.env.WAYLAND_DISPLAY &&
      !process.env.OTTER_CHROME_ALLOW_NO_DISPLAY
    ) {
      throw new Error("Máy Linux này không có DISPLAY/WAYLAND_DISPLAY, không thể mở cửa sổ trình duyệt.");
    }

    const browserExe = this.resolveBrowserBinary(profile);
    const browserVersion = detectBrowserVersionFromPath(browserExe);
    const branded137Plus = isBrandedChrome137Plus(browserExe, browserVersion);

    const userDataDir = path.join(getProfilesRootDir(), profile.id);
    fs.mkdirSync(userDataDir, { recursive: true });
    prepareProfileChromeIdentity(userDataDir, profile.name);

    let proxyBridge: LocalProxyBridge | null = null;
    let localProxyPort: number | null = null;
    if (profile.proxy.type !== "none" && profile.proxy.host && profile.proxy.port) {
      proxyBridge = new LocalProxyBridge(profile.proxy);
      localProxyPort = await proxyBridge.start();
    }

    let effectiveEmulation = { ...profile.emulation };
    if (effectiveEmulation.deviceSpoofEnabled) {
      const preset = getVirtualDevicePreset(effectiveEmulation.devicePresetId);
      const major = extractChromeMajor(browserVersion, effectiveEmulation.userAgent);
      if (preset && !effectiveEmulation.userAgent) {
        effectiveEmulation.userAgent = buildUserAgentForDevice(preset, major);
      } else if (preset && effectiveEmulation.userAgent && browserVersion) {
        // Align UA major with actual local Chrome binary so UA & binary TLS/engine match
        effectiveEmulation.userAgent = buildUserAgentForDevice(preset, major);
      }
    }
    if (effectiveEmulation.timezoneMode === "auto_ip") {
      try {
        const ipRes = await Promise.race([
          checkProxyConnectivity(profile.proxy),
          new Promise<null>((r) => setTimeout(() => r(null), 3500)),
        ]);
        if (ipRes && ipRes.ok && ipRes.timezone) {
          effectiveEmulation = { ...effectiveEmulation, timezone: ipRes.timezone };
        }
      } catch {}
    }

    const debugPort = await getFreePort();
    const allExtensions = listExtensions();
    const extPaths = this.resolveExtensionPaths(profile, allExtensions);

    const args: string[] = [
      `--user-data-dir=${userDataDir}`,
      "--profile-directory=Default",
      `--remote-debugging-port=${debugPort}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-blink-features=AutomationControlled",
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
      "--disable-sync",
      "--metrics-recording-only",
    ];

    if (effectiveEmulation.locale) {
      args.push(`--lang=${effectiveEmulation.locale}`);
    }
    if (effectiveEmulation.userAgent) {
      args.push(`--user-agent=${effectiveEmulation.userAgent}`);
    }
    if (options?.initialRect) {
      args.push(`--window-position=${Math.round(options.initialRect.left)},${Math.round(options.initialRect.top)}`);
      args.push(`--window-size=${Math.round(options.initialRect.width)},${Math.round(options.initialRect.height)}`);
    } else {
      args.push("--window-size=1280,840");
    }
    if (effectiveEmulation.webrtcMode === "disable_non_proxied_udp" || effectiveEmulation.webrtcMode === "disabled") {
      args.push("--force-webrtc-ip-handling-policy=disable_non_proxied_udp");
    }
    if (localProxyPort) {
      args.push(`--proxy-server=http://127.0.0.1:${localProxyPort}`);
      args.push("--proxy-bypass-list=127.0.0.1;localhost");
    }
    if (extPaths.length > 0) {
      args.push("--enable-unsafe-extension-debugging");
      if (!branded137Plus) {
        args.push(`--load-extension=${extPaths.join(",")}`);
      }
    }
    args.push("about:blank");

    const child = spawn(browserExe, args, {
      detached: false,
      stdio: "ignore",
      env: {
        ...process.env,
        ...(effectiveEmulation.timezone ? { TZ: effectiveEmulation.timezone } : {}),
      },
    });

    const cdp = new BrowserCdpSession();
    const info: RunningBrowserInfo = {
      profileId: profile.id,
      profileName: profile.name,
      pid: child.pid ?? 0,
      debugPort,
      wsEndpoint: null,
      localProxyPort,
      startedAt: new Date().toISOString(),
      cdpConnected: false,
      loadedExtensions: !branded137Plus ? extPaths.length : 0,
      browserPath: browserExe,
    };

    const instance: RunningBrowserInstance = {
      profile,
      process: child,
      cdp,
      proxyBridge,
      info,
    };
    this.running.set(profile.id, instance);

    child.once("exit", () => {
      void this.cleanupInstance(profile.id);
    });
    child.once("error", () => {
      void this.cleanupInstance(profile.id);
    });

    try {
      const wsEndpoint = await BrowserCdpSession.waitForWsEndpoint(debugPort, 15000);
      info.wsEndpoint = wsEndpoint;
      await cdp.connect(wsEndpoint);
      info.cdpConnected = true;

      await cdp.enableCleanEmulation(effectiveEmulation, browserVersion);

      if (extPaths.length > 0 && branded137Plus) {
        const extRes = await cdp.tryLoadUnpackedExtensions(extPaths);
        info.loadedExtensions = extRes.loaded;
        if (extRes.errors.length > 0 && extRes.loaded < extPaths.length) {
          info.extensionWarning =
            "Chrome 137+ hạn chế nạp unpacked extension qua CLI; hãy dùng Chrome for Testing, Chromium, Edge hoặc Brave để nạp đầy đủ extension.";
        }
      }

      if (options?.initialRect) {
        await cdp.setWindowBounds(options.initialRect).catch(() => {});
      }

      const rawUrl = options?.startupUrlOverride || profile.startupUrl || "";
      const targetUrl = rawUrl ? validateStartupUrl(rawUrl) : "";
      if (targetUrl) {
        await cdp.navigateFirstPage(targetUrl).catch(() => {});
      }

      touchProfileOpened(profile.id);

      if (options?.setAsActiveTarget) {
        this.applyAsActiveCdpTarget(info);
      }

      return { ...info };
    } catch (err) {
      await this.stopProfile(profile.id).catch(() => {});
      throw err;
    }
  }

  private applyAsActiveCdpTarget(info: RunningBrowserInfo): void {
    cdpBridge.setPort(info.debugPort);
    if (info.wsEndpoint) {
      cdpBridge.setWsEndpoint(info.wsEndpoint);
    }
  }

  setActiveCdpTarget(profileId: string): RunningBrowserInfo {
    const inst = this.running.get(profileId);
    if (!inst) {
      throw new Error(`Profile ${profileId} hiện không chạy`);
    }
    this.applyAsActiveCdpTarget(inst.info);
    return { ...inst.info };
  }

  async startProfilesBatch(
    profileIds: string[],
    options?: { autoArrange?: boolean; displayId?: number; mode?: "auto" | "grid" | "cascade" },
  ): Promise<{ started: RunningBrowserInfo[]; errors: Array<{ profileId: string; error: string }> }> {
    const workArea = resolveWorkArea(options?.displayId);
    const rects =
      options?.autoArrange !== false
        ? computeWindowLayout(profileIds.length, workArea, {
            mode: options?.mode ?? "auto",
            gap: 8,
            padding: 8,
          })
        : [];

    const started: RunningBrowserInfo[] = [];
    const errors: Array<{ profileId: string; error: string }> = [];

    for (let i = 0; i < profileIds.length; i++) {
      const id = profileIds[i]!;
      try {
        const info = await this.startProfile(id, { initialRect: rects[i] });
        started.push(info);
      } catch (err) {
        errors.push({
          profileId: id,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    return { started, errors };
  }

  private async cleanupInstance(profileId: string): Promise<void> {
    const inst = this.running.get(profileId);
    if (!inst) return;
    this.running.delete(profileId);
    inst.cdp.disconnect();
    if (inst.proxyBridge) {
      await inst.proxyBridge.stop().catch(() => {});
    }
  }

  async stopProfile(profileId: string): Promise<boolean> {
    const inst = this.running.get(profileId);
    if (!inst) return false;
    await inst.cdp.closeBrowserGracefully().catch(() => {});
    await new Promise<void>((resolve) => {
      if (inst.process.exitCode !== null || inst.process.killed) {
        resolve();
        return;
      }
      const timer = setTimeout(() => {
        try {
          inst.process.kill("SIGTERM");
        } catch {}
        resolve();
      }, 1500);
      inst.process.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
    });
    await this.cleanupInstance(profileId);
    return true;
  }

  async stopProfilesBatch(profileIds: string[]): Promise<number> {
    const results = await Promise.all(profileIds.map((id) => this.stopProfile(id)));
    return results.filter(Boolean).length;
  }

  async stopAllProfiles(): Promise<number> {
    const ids = Array.from(this.running.keys());
    return this.stopProfilesBatch(ids);
  }

  async focusProfile(profileId: string, setAsActiveTarget = false): Promise<RunningBrowserInfo> {
    const inst = this.running.get(profileId);
    if (!inst) {
      throw new Error(`Profile ${profileId} chưa được mở`);
    }
    await inst.cdp.bringToFront();
    if (setAsActiveTarget) {
      this.applyAsActiveCdpTarget(inst.info);
    }
    return { ...inst.info };
  }

  async arrangeWindows(options: ArrangeWindowsOptions): Promise<{ arranged: number; failed: number }> {
    const targetInstances =
      options.profileIds && options.profileIds.length > 0
        ? options.profileIds
            .map((id) => this.running.get(id))
            .filter((x): x is RunningBrowserInstance => Boolean(x))
        : Array.from(this.running.values());

    if (targetInstances.length === 0) {
      return { arranged: 0, failed: 0 };
    }

    const workArea = resolveWorkArea(options.displayId);
    const rects = computeWindowLayout(targetInstances.length, workArea, options);
    let arranged = 0;
    let failed = 0;

    for (let i = 0; i < targetInstances.length; i++) {
      const inst = targetInstances[i]!;
      const rect = rects[i]!;
      try {
        await inst.cdp.setWindowBounds(rect);
        await inst.cdp.bringToFront().catch(() => {});
        arranged++;
      } catch {
        failed++;
      }
    }
    return { arranged, failed };
  }

  async dispose(): Promise<void> {
    await this.stopAllProfiles();
  }
}

export const browserProfileLauncher = new BrowserProfileLauncher();
