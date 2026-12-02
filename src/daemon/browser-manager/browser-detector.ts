import * as fs from "node:fs";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import type { DetectedBrowser } from "./types";

interface BrowserCandidate {
  id: string;
  name: string;
  path: string;
}

function getWindowsCandidates(): BrowserCandidate[] {
  const localAppData = process.env.LOCALAPPDATA ?? "";
  const programFiles = process.env.ProgramFiles ?? "C:\\Program Files";
  const programFilesX86 = process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)";

  return [
    {
      id: "chrome-for-testing",
      name: "Chrome for Testing / Chromium",
      path: path.join(localAppData, "Chromium", "Application", "chrome.exe"),
    },
    {
      id: "chrome-for-testing-pf",
      name: "Chrome for Testing",
      path: path.join(programFiles, "Google", "Chrome for Testing", "Application", "chrome.exe"),
    },
    {
      id: "chrome",
      name: "Google Chrome",
      path: path.join(programFiles, "Google", "Chrome", "Application", "chrome.exe"),
    },
    {
      id: "chrome-x86",
      name: "Google Chrome (x86)",
      path: path.join(programFilesX86, "Google", "Chrome", "Application", "chrome.exe"),
    },
    {
      id: "chrome-local",
      name: "Google Chrome (Local)",
      path: path.join(localAppData, "Google", "Chrome", "Application", "chrome.exe"),
    },
    {
      id: "edge",
      name: "Microsoft Edge",
      path: path.join(programFilesX86, "Microsoft", "Edge", "Application", "msedge.exe"),
    },
    {
      id: "edge-64",
      name: "Microsoft Edge (64-bit)",
      path: path.join(programFiles, "Microsoft", "Edge", "Application", "msedge.exe"),
    },
    {
      id: "brave",
      name: "Brave Browser",
      path: path.join(programFiles, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
    },
    {
      id: "brave-local",
      name: "Brave Browser (Local)",
      path: path.join(localAppData, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
    },
  ];
}

function getMacCandidates(): BrowserCandidate[] {
  return [
    { id: "chrome", name: "Google Chrome", path: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" },
    { id: "edge", name: "Microsoft Edge", path: "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge" },
    { id: "brave", name: "Brave Browser", path: "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser" },
    { id: "chromium", name: "Chromium", path: "/Applications/Chromium.app/Contents/MacOS/Chromium" },
  ];
}

function resolveCommandInPath(cmd: string): string | null {
  try {
    const res = spawnSync("which", [cmd], { encoding: "utf8", timeout: 2000 });
    if (res.status === 0 && res.stdout) {
      const first = res.stdout.trim().split(/\r?\n/)[0]?.trim();
      if (first && fs.existsSync(first)) return first;
    }
  } catch {}
  return null;
}

function getLinuxCandidates(): BrowserCandidate[] {
  const names: Array<{ id: string; name: string; bin: string }> = [
    { id: "chrome", name: "Google Chrome", bin: "google-chrome" },
    { id: "chrome-stable", name: "Google Chrome (Stable)", bin: "google-chrome-stable" },
    { id: "chromium", name: "Chromium", bin: "chromium" },
    { id: "chromium-browser", name: "Chromium Browser", bin: "chromium-browser" },
    { id: "edge", name: "Microsoft Edge", bin: "microsoft-edge" },
    { id: "brave", name: "Brave Browser", bin: "brave-browser" },
  ];
  const out: BrowserCandidate[] = [];
  for (const item of names) {
    const found = resolveCommandInPath(item.bin);
    if (found) out.push({ id: item.id, name: item.name, path: found });
  }
  return out;
}

/**
 * Reads Chromium/Chrome version directory next to executable on Windows (e.g. `138.0.7204.101`).
 */
export function detectBrowserVersionFromPath(exePath: string): string | null {
  if (!exePath) return null;
  try {
    const dir = path.dirname(exePath);
    if (fs.existsSync(dir)) {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      const versions = entries
        .filter((e) => e.isDirectory() && /^\d+\.\d+\.\d+\.\d+$/.test(e.name))
        .map((e) => e.name)
        .sort((a, b) => {
          const pa = a.split(".").map(Number);
          const pb = b.split(".").map(Number);
          for (let i = 0; i < 4; i++) {
            if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pb[i] ?? 0) - (pa[i] ?? 0);
          }
          return 0;
        });
      if (versions.length > 0) return versions[0]!;
    }
  } catch {}
  return null;
}

/**
 * Chrome Stable 137+ removed `--load-extension` CLI flag on branded builds,
 * requiring CDP `Extensions.loadUnpacked` (or Edge/Chromium/Chrome for Testing).
 */
export function isBrandedChrome137Plus(exePath: string, version: string | null): boolean {
  const lower = (exePath || "").toLowerCase();
  const isChromeExe = lower.endsWith("chrome.exe") || lower.endsWith("/google chrome") || lower.endsWith("/google-chrome") || lower.endsWith("/google-chrome-stable");
  const isTestingOrAlt =
    lower.includes("chrome for testing") ||
    lower.includes("chromium") ||
    lower.includes("msedge") ||
    lower.includes("brave");
  if (!isChromeExe || isTestingOrAlt) return false;
  if (!version) return false;
  const major = Number.parseInt(version.split(".")[0] ?? "0", 10);
  return Number.isFinite(major) && major >= 137;
}

export function detectInstalledBrowsers(): DetectedBrowser[] {
  let candidates: BrowserCandidate[] = [];
  if (process.platform === "win32") {
    candidates = getWindowsCandidates();
  } else if (process.platform === "darwin") {
    candidates = getMacCandidates();
  } else {
    candidates = getLinuxCandidates();
  }

  const seen = new Set<string>();
  const detected: DetectedBrowser[] = [];
  for (const c of candidates) {
    if (!c.path) continue;
    const normalized = path.resolve(c.path);
    const key = process.platform === "win32" ? normalized.toLowerCase() : normalized;
    if (seen.has(key)) continue;
    if (!fs.existsSync(normalized)) continue;
    seen.add(key);
    const version = detectBrowserVersionFromPath(normalized);
    detected.push({
      id: c.id,
      name: c.name,
      path: normalized,
      version,
      isChrome137Plus: isBrandedChrome137Plus(normalized, version),
    });
  }
  return detected;
}
