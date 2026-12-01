import { spawn, type Subprocess } from "bun";
import * as path from "node:path";
import * as fs from "node:fs";
import * as os from "node:os";

export type TunnelProvider = "cloudflare" | "tunnelvn";
export type TunnelVnBackend = "auto" | "pangolin" | "native";

export type StartTunnelOptions = {
  provider?: TunnelProvider;
  port?: number;
  /** Subdomain cố định cho TunnelVN → https://<sub>.tunnel.vn (hoặc *.tun.tunnel.vn qua Pangolin). */
  subdomain?: string;
  backend?: TunnelVnBackend;
  region?: string;
  onUrlReady?: (url: string) => void;
};

let tunnelProcess: Subprocess | null = null;
let currentTunnelUrl: string | null = null;
let currentProvider: TunnelProvider | null = null;
let tunnelStatus: "idle" | "starting" | "running" | "error" | "stopped" = "idle";
let lastTunnelError: string | null = null;

const isWin = process.platform === "win32";

function whichBinary(name: string): string | null {
  try {
    const whichCmd = isWin ? ["where.exe", name] : ["which", name];
    const proc = Bun.spawnSync(whichCmd);
    if (proc.exitCode === 0) {
      const out = proc.stdout.toString().trim().split(/\r?\n/)[0]?.trim();
      if (out && fs.existsSync(out)) return out;
    }
  } catch {}
  return null;
}

function saveTunnelUrl(url: string): void {
  try {
    const savePaths = [
      path.join(process.cwd(), "tunnel.url"),
      path.join(os.homedir(), ".otter", "tunnel.url"),
      process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, "Otter", "tunnel.url") : null,
    ].filter(Boolean) as string[];
    for (const sp of savePaths) {
      const d = path.dirname(sp);
      if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
      fs.writeFileSync(sp, url, "utf8");
    }
  } catch {}
}

function persistTunnelVnPrefs( partial: { subdomain?: string; backend?: string; region?: string } ): void {
  try {
    const p = path.join(os.homedir(), ".otter", "tunnelvn.json");
    let cur: Record<string, string> = {};
    try {
      cur = JSON.parse(fs.readFileSync(p, "utf8"));
    } catch {}
    const next = {
      ...cur,
      ...(partial.subdomain ? { subdomain: partial.subdomain } : {}),
      ...(partial.backend ? { backend: partial.backend } : {}),
      ...(partial.region ? { region: partial.region } : {}),
      updatedAt: new Date().toISOString(),
    };
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, JSON.stringify(next, null, 2), "utf8");
  } catch {}
}

function loadTunnelVnPrefs(): { subdomain?: string; backend?: string; region?: string } {
  try {
    return JSON.parse(fs.readFileSync(path.join(os.homedir(), ".otter", "tunnelvn.json"), "utf8"));
  } catch {
    return {};
  }
}

/** Provider mặc định: OTTER_TUNNEL_PROVIDER=tunnelvn|cloudflare (mặc định cloudflare). */
export function getConfiguredTunnelProvider(): TunnelProvider {
  const raw = (process.env.OTTER_TUNNEL_PROVIDER || process.env.OTTER_TUNNEL || "").trim().toLowerCase();
  if (raw === "tunnelvn" || raw === "tvn" || raw === "tunnel.vn") return "tunnelvn";
  return "cloudflare";
}

export function getOtterBinDir(): string {
  if (process.env.OTTER_BIN_DIR?.trim()) return process.env.OTTER_BIN_DIR.trim();
  if (isWin && process.env.LOCALAPPDATA) {
    return path.join(process.env.LOCALAPPDATA, "Otter", "bin");
  }
  return path.join(os.homedir(), ".otter", "bin");
}

export function getCloudflaredPath(): string | null {
  const binaryName = isWin ? "cloudflared.exe" : "cloudflared";
  const candidates = [
    path.join(process.cwd(), "bin", binaryName),
    path.join(path.dirname(process.execPath), "bin", binaryName),
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, "Otter", "bin", binaryName) : null,
    path.join(os.homedir(), ".otter", "bin", binaryName),
    "C:\\App\\cloudflared\\cloudflared.exe",
  ].filter(Boolean) as string[];

  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return whichBinary("cloudflared");
}

let cloudflaredDownloadInFlight: Promise<string | null> | null = null;

export async function ensureCloudflaredBinary(): Promise<string | null> {
  const existing = getCloudflaredPath();
  if (existing) return existing;

  if (process.env.NODE_ENV === "test" || process.env.OTTER_NO_AUTO_INSTALL === "1") {
    return null;
  }

  if (cloudflaredDownloadInFlight) return cloudflaredDownloadInFlight;

  const run = (async (): Promise<string | null> => {
    const binDir = getOtterBinDir();
    const binaryName = isWin ? "cloudflared.exe" : "cloudflared";
    const destPath = path.join(binDir, binaryName);
    const isMac = process.platform === "darwin";
    const arch = process.arch === "arm64" ? "arm64" : "amd64";

    try {
      fs.mkdirSync(binDir, { recursive: true });
      let downloadUrl = "";
      if (isWin) {
        downloadUrl = "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe";
      } else if (isMac) {
        downloadUrl = `https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-darwin-${arch}.tgz`;
      } else {
        downloadUrl = `https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-${arch}`;
      }

      console.log(`[*] Downloading cloudflared from ${downloadUrl} -> ${destPath}`);
      const res = await fetch(downloadUrl, { headers: { "User-Agent": "otter-tunnel-setup" } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());

      if (isMac) {
        const tempTgz = path.join(binDir, `cloudflared-darwin-${arch}.tgz`);
        fs.writeFileSync(tempTgz, buf);
        try {
          const exitCode = await spawn(["tar", "-xzf", tempTgz, "-C", binDir], {
            stdout: "ignore",
            stderr: "pipe",
          }).exited;
          if (exitCode !== 0) throw new Error(`tar exited with ${exitCode}`);
        } finally {
          try { fs.unlinkSync(tempTgz); } catch {}
        }
      } else {
        fs.writeFileSync(destPath, buf);
      }

      if (!isWin) {
        fs.chmodSync(destPath, 0o755);
      }

      const stat = fs.statSync(destPath);
      if (stat.size <= 5 * 1024 * 1024) {
        throw new Error(`Downloaded file too small (${stat.size} bytes)`);
      }

      console.log(`[+] cloudflared ready at ${destPath}`);
      return destPath;
    } catch (err: any) {
      console.warn(`[!] Auto-download cloudflared failed: ${err.message}`);
      return null;
    }
  })();

  cloudflaredDownloadInFlight = run;
  try {
    return await run;
  } finally {
    if (cloudflaredDownloadInFlight === run) {
      cloudflaredDownloadInFlight = null;
    }
  }
}

export function getTunnelVnPath(): string | null {
  const binaryName = isWin ? "tunnelvn.exe" : "tunnelvn";
  const local = process.env.LOCALAPPDATA;
  const candidates = [
    process.env.OTTER_TUNNELVN_BIN || null,
    path.join(process.cwd(), "bin", binaryName),
    path.join(path.dirname(process.execPath), "bin", binaryName),
    local ? path.join(local, "Otter", "bin", binaryName) : null,
    local ? path.join(local, "TunnelVN", "bin", binaryName) : null,
    local ? path.join(local, "tunnelvn", "bin", binaryName) : null,
    process.env.APPDATA ? path.join(process.env.APPDATA, "tunnelvn", "bin", binaryName) : null,
  ].filter(Boolean) as string[];

  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return whichBinary("tunnelvn");
}

/** Đường dẫn credentials TunnelVN (sau `tunnelvn login`). */
export function getTunnelVnCredentialsPath(): string {
  if (process.env.OTTER_TUNNELVN_CREDS_FILE) return process.env.OTTER_TUNNELVN_CREDS_FILE;
  if (process.env.APPDATA) return path.join(process.env.APPDATA, "tunnelvn", "credentials.toml");
  return path.join(os.homedir(), ".config", "tunnelvn", "credentials.toml");
}

/** TunnelVN bắt buộc tài khoản — kiểm tra đã login (có token) chưa. */
export function getTunnelVnAccountStatus(): {
  loggedIn: boolean;
  email: string | null;
  controlUrl: string | null;
  credsPath: string;
} {
  const credsPath = getTunnelVnCredentialsPath();
  try {
    const raw = fs.readFileSync(credsPath, "utf8");
    const token = raw.match(/^\s*token\s*=\s*"?([^"\r\n]+)"?\s*$/m)?.[1]?.trim() || "";
    const email = raw.match(/^\s*email\s*=\s*"?([^"\r\n]+)"?\s*$/m)?.[1]?.trim() || null;
    const controlUrl = raw.match(/^\s*control_url\s*=\s*"?([^"\r\n]+)"?\s*$/m)?.[1]?.trim() || null;
    const hasEnvToken = Boolean(process.env.OTTER_TUNNELVN_TOKEN?.trim());
    return {
      loggedIn: Boolean(token) || hasEnvToken,
      email: email && email !== "null" ? email : null,
      controlUrl,
      credsPath,
    };
  } catch {
    return {
      loggedIn: Boolean(process.env.OTTER_TUNNELVN_TOKEN?.trim()),
      email: null,
      controlUrl: null,
      credsPath,
    };
  }
}

function markRunning(url: string, provider: TunnelProvider, onUrlReady?: (url: string) => void): void {
  currentTunnelUrl = url.replace(/\/+$/, "");
  currentProvider = provider;
  tunnelStatus = "running";
  saveTunnelUrl(currentTunnelUrl);
  const label = provider === "tunnelvn" ? "TunnelVN (domain cố định)" : "Cloudflare Quick Tunnel";
  console.log(`\n=======================================================`);
  console.log(`[+] 🌐 ${label}: ${currentTunnelUrl}`);
  console.log(`[+] 🔗 MCP Endpoint: ${currentTunnelUrl}/mcp`);
  console.log(`[+] 🔗 SSE Endpoint: ${currentTunnelUrl}/sse`);
  console.log(`=======================================================\n`);
  onUrlReady?.(currentTunnelUrl);
}

function attachProcessStreams(
  proc: Subprocess,
  onChunk: (text: string) => void
): void {
  (async () => {
    if (proc.stdout && typeof proc.stdout !== "number") {
      for await (const chunk of proc.stdout) onChunk(new TextDecoder().decode(chunk));
    }
  })();
  (async () => {
    if (proc.stderr && typeof proc.stderr !== "number") {
      for await (const chunk of proc.stderr) onChunk(new TextDecoder().decode(chunk));
    }
  })();
}

async function startCloudflareQuickTunnel(
  port: number,
  onUrlReady?: (url: string) => void
): Promise<string> {
  const cloudflaredPath = await ensureCloudflaredBinary();
  if (!cloudflaredPath) {
    const err = "Không tìm thấy file thực thi 'cloudflared' trong bin/ hoặc hệ thống.";
    tunnelStatus = "error";
    lastTunnelError = err;
    throw new Error(err);
  }

  tunnelStatus = "starting";
  lastTunnelError = null;
  currentProvider = "cloudflare";

  return new Promise((resolve, reject) => {
    let resolved = false;
    const timeout = setTimeout(() => {
      if (!resolved) {
        resolved = true;
        tunnelStatus = "error";
        lastTunnelError = "Hết thời gian chờ cấp phát Quick Tunnel (20s).";
        reject(new Error(lastTunnelError));
      }
    }, 20000);

    try {
      const isolatedConfigPath = path.join(process.cwd(), "scratch", "quick-tunnel.yml");
      if (!fs.existsSync(path.dirname(isolatedConfigPath))) {
        fs.mkdirSync(path.dirname(isolatedConfigPath), { recursive: true });
      }
      if (!fs.existsSync(isolatedConfigPath)) {
        fs.writeFileSync(isolatedConfigPath, "# Quick Tunnel Empty Config\n", "utf8");
      }

      tunnelProcess = spawn({
        cmd: [cloudflaredPath, "tunnel", "--config", isolatedConfigPath, "--url", `http://127.0.0.1:${port}`],
        stdout: "pipe",
        stderr: "pipe",
        onExit(_proc, exitCode, _signalCode, error) {
          tunnelStatus = "stopped";
          currentTunnelUrl = null;
          currentProvider = null;
          tunnelProcess = null;
          if (!resolved) {
            resolved = true;
            clearTimeout(timeout);
            reject(new Error(`cloudflared thoát đột ngột (code: ${exitCode}, error: ${error})`));
          }
        },
      });

      const handle = (text: string) => {
        const match = text.match(/https:\/\/(?!api\.)[a-zA-Z0-9-]+\.trycloudflare\.com/i);
        if (match && !resolved) {
          resolved = true;
          clearTimeout(timeout);
          markRunning(match[0], "cloudflare", onUrlReady);
          resolve(currentTunnelUrl!);
        }
      };

      attachProcessStreams(tunnelProcess, handle);
    } catch (err: any) {
      clearTimeout(timeout);
      tunnelStatus = "error";
      lastTunnelError = err.message;
      reject(err);
    }
  });
}

function sanitizeSubdomain(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

async function startTunnelVn(opts: StartTunnelOptions): Promise<string> {
  const bin = getTunnelVnPath();
  if (!bin) {
    const err =
      "Chưa cài TunnelVN CLI. Tải tại https://get.tunnel.vn/win (Windows) hoặc https://get.tunnel.vn/sh, rồi chạy `tunnelvn login`.";
    tunnelStatus = "error";
    lastTunnelError = err;
    throw new Error(err);
  }

  const account = getTunnelVnAccountStatus();
  if (!account.loggedIn) {
    const err =
      "TunnelVN cần tài khoản. Đăng ký/đăng nhập tại https://tunnel.vn rồi chạy `tunnelvn login` trên máy này (hoặc đặt OTTER_TUNNELVN_TOKEN).";
    tunnelStatus = "error";
    lastTunnelError = err;
    throw new Error(err);
  }

  const prefs = loadTunnelVnPrefs();
  const subdomain = sanitizeSubdomain(
    opts.subdomain ||
      process.env.OTTER_TUNNELVN_SUBDOMAIN ||
      prefs.subdomain ||
      ""
  );
  if (!subdomain || subdomain.length < 2) {
    const err =
      "Chọn subdomain cố định (VD: otter-nha → https://otter-nha.tunnel.vn). Điền trên Dashboard hoặc đặt OTTER_TUNNELVN_SUBDOMAIN.";
    tunnelStatus = "error";
    lastTunnelError = err;
    throw new Error(err);
  }

  const backend = (opts.backend ||
    process.env.OTTER_TUNNELVN_BACKEND ||
    prefs.backend ||
    "auto") as TunnelVnBackend;
  const region = (opts.region || process.env.OTTER_TUNNELVN_REGION || prefs.region || "").trim();
  const port = opts.port ?? Number(process.env.PORT || 1993);
  const host = "127.0.0.1";

  persistTunnelVnPrefs({ subdomain, backend, ...(region ? { region } : {}) });

  tunnelStatus = "starting";
  lastTunnelError = null;
  currentProvider = "tunnelvn";

  const cmd = [
    bin,
    "http",
    String(port),
    "--host",
    host,
    "--subdomain",
    subdomain,
    "--backend",
    backend === "native" || backend === "pangolin" ? backend : "auto",
    "--no-inspect",
  ];
  if (region) {
    cmd.push("--region", region);
  }
  if (process.env.OTTER_TUNNELVN_TOKEN) {
    cmd.push("--token", process.env.OTTER_TUNNELVN_TOKEN);
  }
  if (process.env.OTTER_TUNNELVN_CONTROL_URL) {
    cmd.push("--control-url", process.env.OTTER_TUNNELVN_CONTROL_URL);
  }

  return new Promise((resolve, reject) => {
    let resolved = false;
    const logBuf: string[] = [];
    const timeout = setTimeout(() => {
      if (!resolved) {
        resolved = true;
        tunnelStatus = "error";
        const tail = logBuf.join("").slice(-800);
        lastTunnelError = `Hết thời gian chờ TunnelVN (60s). ${tail || "Kiểm tra login/token và cổng 4443 hoặc dùng --backend pangolin."}`;
        try {
          tunnelProcess?.kill();
        } catch {}
        reject(new Error(lastTunnelError));
      }
    }, 60000);

    try {
      tunnelProcess = spawn({
        cmd,
        stdout: "pipe",
        stderr: "pipe",
        env: { ...process.env },
        onExit(_proc, exitCode, _signalCode, error) {
          tunnelStatus = "stopped";
          currentTunnelUrl = null;
          currentProvider = null;
          tunnelProcess = null;
          if (!resolved) {
            resolved = true;
            clearTimeout(timeout);
            const tail = logBuf.join("").slice(-800);
            reject(
              new Error(
                `tunnelvn thoát đột ngột (code: ${exitCode}${error ? `, ${error}` : ""}). ${tail}`
              )
            );
          }
        },
      });

      const handle = (text: string) => {
        logBuf.push(text);
        if (logBuf.length > 40) logBuf.shift();
        // Bắt URL công khai *.tunnel.vn / *.tun.tunnel.vn.
        // Loại endpoint điều khiển: api/get/www/vpn (banner Pangolin in "Endpoint: https://vpn.tunnel.vn").
        const reserved = /^(?:api|get|www|vpn)\.tunnel\.vn$/i;
        const all = [...text.matchAll(/https:\/\/([a-zA-Z0-9][a-zA-Z0-9.-]*\.tunnel\.vn)/gi)].map(
          (m) => m[0].replace(/\/+$/, "")
        );
        const candidates = all.filter((u) => {
          try {
            return !reserved.test(new URL(u).hostname);
          } catch {
            return false;
          }
        });
        // Ưu tiên URL chứa subdomain yêu cầu; hoặc dòng banner "... https://x --> local"
        let chosen =
          candidates.find((u) => u.toLowerCase().includes(`${subdomain}.`)) ||
          candidates.find((u) => /-->/.test(text) && text.includes(u)) ||
          candidates[0];
        if (chosen && !resolved) {
          resolved = true;
          clearTimeout(timeout);
          markRunning(chosen, "tunnelvn", opts.onUrlReady);
          resolve(currentTunnelUrl!);
        }
      };

      attachProcessStreams(tunnelProcess, handle);
    } catch (err: any) {
      clearTimeout(timeout);
      tunnelStatus = "error";
      lastTunnelError = err.message;
      reject(err);
    }
  });
}

/**
 * Khởi động tunnel theo provider (Cloudflare Quick Tunnel hoặc TunnelVN domain cố định).
 * Giữ tên startQuickTunnel cho tương thích — tôn trọng OTTER_TUNNEL_PROVIDER.
 */
export async function startTunnel(opts: StartTunnelOptions = {}): Promise<string> {
  const provider = opts.provider || getConfiguredTunnelProvider();
  const port = opts.port ?? Number(process.env.PORT || 1993);

  if (tunnelProcess && currentTunnelUrl) {
    if (!opts.provider || opts.provider === currentProvider) {
      return currentTunnelUrl;
    }
    stopQuickTunnel();
  }

  if (provider === "tunnelvn") {
    return startTunnelVn({ ...opts, port });
  }
  return startCloudflareQuickTunnel(port, opts.onUrlReady);
}

/** @deprecated alias — dùng startTunnel */
export async function startQuickTunnel(
  port: number = 1993,
  onUrlReady?: (url: string) => void
): Promise<string> {
  return startTunnel({ port, onUrlReady });
}

export function stopQuickTunnel(): void {
  if (tunnelProcess) {
    try {
      tunnelProcess.kill();
    } catch {}
    tunnelProcess = null;
    currentTunnelUrl = null;
    currentProvider = null;
    tunnelStatus = "stopped";
    console.log("[*] Đã dừng tunnel công khai.");
  }
}

export function getQuickTunnelStatus() {
  const prefs = loadTunnelVnPrefs();
  const account = getTunnelVnAccountStatus();
  return {
    status: tunnelStatus,
    provider: currentProvider || getConfiguredTunnelProvider(),
    url: currentTunnelUrl,
    mcpUrl: currentTunnelUrl ? `${currentTunnelUrl}/mcp` : null,
    sseUrl: currentTunnelUrl ? `${currentTunnelUrl}/sse` : null,
    error: lastTunnelError,
    tunnelvn: {
      available: Boolean(getTunnelVnPath()),
      binary: getTunnelVnPath(),
      loggedIn: account.loggedIn,
      email: account.email,
      subdomain: process.env.OTTER_TUNNELVN_SUBDOMAIN || prefs.subdomain || null,
      backend: process.env.OTTER_TUNNELVN_BACKEND || prefs.backend || "auto",
      region: process.env.OTTER_TUNNELVN_REGION || prefs.region || null,
      guideUrl: "https://tunnel.vn/huong-dan",
      registerUrl: "https://tunnel.vn/login",
      installWinUrl: "https://get.tunnel.vn/win",
      installShUrl: "https://get.tunnel.vn/sh",
    },
    cloudflare: {
      available: Boolean(getCloudflaredPath()),
      binary: getCloudflaredPath(),
    },
  };
}

export function openTunnelInBrowser(): boolean {
  if (!currentTunnelUrl) return false;
  try {
    if (process.platform === "win32") {
      spawn({ cmd: ["cmd.exe", "/c", "start", currentTunnelUrl] });
    } else if (process.platform === "darwin") {
      spawn({ cmd: ["open", currentTunnelUrl] });
    } else {
      spawn({ cmd: ["xdg-open", currentTunnelUrl] });
    }
    return true;
  } catch {
    return false;
  }
}

process.on("exit", () => stopQuickTunnel());
process.on("SIGINT", () => {
  stopQuickTunnel();
  process.exit(0);
});
process.on("SIGTERM", () => {
  stopQuickTunnel();
  process.exit(0);
});
