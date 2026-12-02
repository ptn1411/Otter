import type { BrowserEmulationConfig, WindowRect } from "./types";
import {
  buildDeviceFingerprintInjectionScript,
  buildUserAgentMetadataForDevice,
  getVirtualDevicePreset,
} from "./virtual-devices";

interface PendingCall {
  resolve: (value: any) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Lightweight per-instance CDP client built on Bun's native WebSocket.
 * Handles clean emulation overrides (timezone, locale, UA, geolocation) across
 * main pages and nested OOPIF iframes, plus window bounds & graceful shutdown.
 */
export class BrowserCdpSession {
  private ws: WebSocket | null = null;
  private nextId = 1;
  private pending = new Map<number, PendingCall>();
  private eventHandlers = new Map<string, Set<(params: any, sessionId?: string) => void>>();
  private attachedSessions = new Set<string>();
  private activeEmulation: BrowserEmulationConfig | null = null;
  private activeBrowserVersion: string | null = null;
  private activeInjectionScript = "";
  private isConnected = false;

  static async waitForWsEndpoint(port: number, timeoutMs = 15000): Promise<string> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        const res = await fetch(`http://127.0.0.1:${port}/json/version`, {
          signal: AbortSignal.timeout(1500),
        });
        if (res.ok) {
          const data: any = await res.json();
          if (data?.webSocketDebuggerUrl) {
            return String(data.webSocketDebuggerUrl);
          }
        }
      } catch {
        // Retry until Chromium opens debugging port
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error(`Không thể kết nối CDP trên cổng ${port} sau ${timeoutMs}ms`);
  }

  async connect(wsUrl: string): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      this.ws = ws;
      let settled = false;

      ws.addEventListener("open", () => {
        this.isConnected = true;
        if (!settled) {
          settled = true;
          resolve();
        }
      });

      ws.addEventListener("error", () => {
        this.isConnected = false;
        if (!settled) {
          settled = true;
          reject(new Error(`Không thể mở kết nối CDP WebSocket tới ${wsUrl}`));
        }
      });

      ws.addEventListener("message", (event) => {
        try {
          const raw = typeof event.data === "string" ? event.data : String(event.data);
          const msg = JSON.parse(raw);
          if (typeof msg.id === "number") {
            const call = this.pending.get(msg.id);
            if (call) {
              this.pending.delete(msg.id);
              clearTimeout(call.timer);
              if (msg.error) {
                call.reject(new Error(msg.error.message || `CDP error ${msg.error.code}`));
              } else {
                call.resolve(msg.result ?? {});
              }
            }
          } else if (msg.method) {
            const handlers = this.eventHandlers.get(msg.method);
            if (handlers) {
              for (const fn of handlers) {
                try {
                  fn(msg.params ?? {}, msg.sessionId);
                } catch {}
              }
            }
          }
        } catch {}
      });

      ws.addEventListener("close", () => {
        this.isConnected = false;
        for (const call of this.pending.values()) {
          clearTimeout(call.timer);
          call.reject(new Error("CDP WebSocket closed"));
        }
        this.pending.clear();
      });
    });
  }

  on(method: string, handler: (params: any, sessionId?: string) => void): void {
    let set = this.eventHandlers.get(method);
    if (!set) {
      set = new Set();
      this.eventHandlers.set(method, set);
    }
    set.add(handler);
  }

  async send(method: string, params: Record<string, unknown> = {}, sessionId?: string, timeoutMs = 8000): Promise<any> {
    if (!this.ws || !this.isConnected) {
      throw new Error("CDP client chưa kết nối");
    }
    const id = this.nextId++;
    const payload: Record<string, unknown> = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP call timeout: ${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.ws!.send(JSON.stringify(payload));
      } catch (err) {
        this.pending.delete(id);
        clearTimeout(timer);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  private async applyEmulationToSession(
    sessionId: string,
    emulation: BrowserEmulationConfig,
    waitingForDebugger: boolean,
  ): Promise<void> {
    if (this.attachedSessions.has(sessionId)) {
      if (waitingForDebugger) {
        await this.send("Runtime.runIfWaitingForDebugger", {}, sessionId).catch(() => {});
      }
      return;
    }
    this.attachedSessions.add(sessionId);

    const tasks: Promise<unknown>[] = [
      this.send("Page.enable", {}, sessionId).catch(() => {}),
      this.send(
        "Target.setAutoAttach",
        { autoAttach: true, waitForDebuggerOnStart: true, flatten: true },
        sessionId,
      ).catch(() => {}),
    ];

    if (emulation.timezone) {
      tasks.push(
        this.send("Emulation.setTimezoneOverride", { timezoneId: emulation.timezone }, sessionId).catch(() => {}),
      );
    }
    if (emulation.locale) {
      tasks.push(
        this.send("Emulation.setLocaleOverride", { locale: emulation.locale.replace("-", "_") }, sessionId).catch(
          () => {},
        ),
      );
    }
    if (emulation.userAgent) {
      const uaMeta = emulation.deviceSpoofEnabled
        ? buildUserAgentMetadataForDevice(emulation, this.activeBrowserVersion)
        : undefined;
      tasks.push(
        this.send(
          "Emulation.setUserAgentOverride",
          {
            userAgent: emulation.userAgent,
            ...(emulation.acceptLanguage ? { acceptLanguage: emulation.acceptLanguage } : {}),
            ...(emulation.platform ? { platform: emulation.platform } : {}),
            ...(uaMeta ? { userAgentMetadata: uaMeta } : {}),
          },
          sessionId,
        ).catch(() => {}),
      );
    }
    if (emulation.deviceSpoofEnabled) {
      if (emulation.hardwareConcurrency > 0) {
        tasks.push(
          this.send(
            "Emulation.setHardwareConcurrencyOverride",
            { hardwareConcurrency: emulation.hardwareConcurrency },
            sessionId,
          ).catch(() => {}),
        );
      }
      const preset = getVirtualDevicePreset(emulation.devicePresetId);
      if (preset?.mobile) {
        tasks.push(
          this.send(
            "Emulation.setDeviceMetricsOverride",
            {
              width: emulation.screenWidth || preset.screenWidth,
              height: emulation.screenHeight || preset.screenHeight,
              deviceScaleFactor: emulation.devicePixelRatio || preset.devicePixelRatio,
              mobile: true,
            },
            sessionId,
          ).catch(() => {}),
        );
      }
      if (this.activeInjectionScript) {
        tasks.push(
          this.send(
            "Page.addScriptToEvaluateOnNewDocument",
            { source: this.activeInjectionScript },
            sessionId,
          ).catch(() => {}),
        );
      }
    }
    if (
      emulation.geolocationMode === "custom" &&
      typeof emulation.latitude === "number" &&
      typeof emulation.longitude === "number"
    ) {
      tasks.push(
        this.send(
          "Emulation.setGeolocationOverride",
          {
            latitude: emulation.latitude,
            longitude: emulation.longitude,
            accuracy: emulation.accuracy ?? 50,
          },
          sessionId,
        ).catch(() => {}),
      );
    }

    await Promise.all(tasks);

    if (waitingForDebugger) {
      await this.send("Runtime.runIfWaitingForDebugger", {}, sessionId).catch(() => {});
    } else if (emulation.deviceSpoofEnabled && this.activeInjectionScript) {
      await this.send(
        "Runtime.evaluate",
        { expression: this.activeInjectionScript, silent: true },
        sessionId,
      ).catch(() => {});
    }
  }

  async enableCleanEmulation(emulation: BrowserEmulationConfig, browserVersion?: string | null): Promise<void> {
    this.activeEmulation = emulation;
    this.activeBrowserVersion = browserVersion ?? null;
    this.activeInjectionScript = emulation.deviceSpoofEnabled
      ? buildDeviceFingerprintInjectionScript(emulation)
      : "";

    this.on("Target.attachedToTarget", (params) => {
      const sessionId = String(params.sessionId ?? "");
      const targetInfo = (params.targetInfo ?? {}) as { type?: string };
      const waiting = Boolean(params.waitingForDebugger);
      if (!sessionId) return;

      if (targetInfo.type === "page" || targetInfo.type === "iframe") {
        void this.applyEmulationToSession(sessionId, emulation, waiting);
      } else if (waiting) {
        void this.send("Runtime.runIfWaitingForDebugger", {}, sessionId).catch(() => {});
      }
    });

    this.on("Target.detachedFromTarget", (params) => {
      const sessionId = String(params.sessionId ?? "");
      if (sessionId) this.attachedSessions.delete(sessionId);
    });

    await this.send("Target.setDiscoverTargets", { discover: true }).catch(() => {});
    await this.send("Target.setAutoAttach", {
      autoAttach: true,
      waitForDebuggerOnStart: true,
      flatten: true,
    }).catch(() => {});

    const res = await this.send("Target.getTargets").catch(() => ({ targetInfos: [] }));
    const targets = (res.targetInfos ?? []) as Array<{ targetId: string; type: string }>;
    for (const t of targets) {
      if (t.type === "page") {
        const attached = await this.send("Target.attachToTarget", {
          targetId: t.targetId,
          flatten: true,
        }).catch(() => null);
        if (attached?.sessionId) {
          await this.applyEmulationToSession(String(attached.sessionId), emulation, false);
        }
      }
    }
  }

  async tryLoadUnpackedExtensions(extensionPaths: string[]): Promise<{ loaded: number; errors: string[] }> {
    let loaded = 0;
    const errors: string[] = [];
    for (const extPath of extensionPaths) {
      try {
        await this.send("Extensions.loadUnpacked", { path: extPath }, undefined, 4000);
        loaded++;
      } catch (err) {
        errors.push(err instanceof Error ? err.message : String(err));
      }
    }
    return { loaded, errors };
  }

  async navigateFirstPage(url: string): Promise<void> {
    if (!url || url === "about:blank") return;
    const res = await this.send("Target.getTargets");
    const targets = (res.targetInfos ?? []) as Array<{ targetId: string; type: string }>;
    const pageTarget = targets.find((t) => t.type === "page");
    if (pageTarget) {
      const attached = await this.send("Target.attachToTarget", {
        targetId: pageTarget.targetId,
        flatten: true,
      });
      const sessionId = String(attached.sessionId ?? "");
      if (sessionId) {
        if (this.activeEmulation) {
          await this.applyEmulationToSession(sessionId, this.activeEmulation, false);
        }
        await this.send("Page.navigate", { url }, sessionId);
      }
    } else {
      const created = await this.send("Target.createTarget", { url: "about:blank" });
      const targetId = String(created.targetId ?? "");
      if (!targetId) return;
      const attached = await this.send("Target.attachToTarget", { targetId, flatten: true });
      const sessionId = String(attached.sessionId ?? "");
      if (sessionId && this.activeEmulation) {
        await this.applyEmulationToSession(sessionId, this.activeEmulation, false);
      }
      if (sessionId) {
        await this.send("Page.navigate", { url }, sessionId);
      }
    }
  }

  async setWindowBounds(rect: WindowRect): Promise<void> {
    const res = await this.send("Target.getTargets");
    const targets = (res.targetInfos ?? []) as Array<{ targetId: string; type: string }>;
    const pageTarget = targets.find((t) => t.type === "page");
    if (!pageTarget) {
      throw new Error("Không tìm thấy cửa sổ trình duyệt để sắp xếp");
    }
    const win = await this.send("Browser.getWindowForTarget", { targetId: pageTarget.targetId });
    const windowId = Number(win.windowId);
    const currentBounds = (win.bounds ?? {}) as { windowState?: string };
    if (currentBounds.windowState && currentBounds.windowState !== "normal") {
      await this.send("Browser.setWindowBounds", {
        windowId,
        bounds: { windowState: "normal" },
      });
    }
    await this.send("Browser.setWindowBounds", {
      windowId,
      bounds: {
        left: Math.round(rect.left),
        top: Math.round(rect.top),
        width: Math.max(320, Math.round(rect.width)),
        height: Math.max(240, Math.round(rect.height)),
      },
    });
  }

  async bringToFront(): Promise<void> {
    const res = await this.send("Target.getTargets");
    const targets = (res.targetInfos ?? []) as Array<{ targetId: string; type: string }>;
    const pageTarget = targets.find((t) => t.type === "page");
    if (!pageTarget) return;

    const win = await this.send("Browser.getWindowForTarget", { targetId: pageTarget.targetId }).catch(() => null);
    if (win?.windowId && win.bounds?.windowState === "minimized") {
      await this.send("Browser.setWindowBounds", {
        windowId: Number(win.windowId),
        bounds: { windowState: "normal" },
      }).catch(() => {});
    }
    await this.send("Target.activateTarget", { targetId: pageTarget.targetId }).catch(() => {});
    const attached = await this.send("Target.attachToTarget", {
      targetId: pageTarget.targetId,
      flatten: true,
    }).catch(() => null);
    if (attached?.sessionId) {
      await this.send("Page.bringToFront", {}, String(attached.sessionId)).catch(() => {});
    }
  }

  async closeBrowserGracefully(): Promise<void> {
    if (!this.isConnected) return;
    await this.send("Browser.close").catch(() => {});
  }

  disconnect(): void {
    this.isConnected = false;
    if (this.ws) {
      try {
        this.ws.close();
      } catch {}
      this.ws = null;
    }
  }
}
