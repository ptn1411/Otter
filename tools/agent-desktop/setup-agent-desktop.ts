/**
 * Self-contained setup helper for agent-desktop (github.com/vercel-labs/agent-desktop)
 * Downloads the standalone prebuilt binary directly from GitHub Releases (no Node.js/npm required),
 * falling back to `npm install -g agent-desktop` if GitHub download fails.
 */
import * as fs from "node:fs/promises";
import * as path from "node:path";
import * as os from "node:os";
import { executeCommand } from "../../src/daemon/terminal";
import { findAgentDesktopCommand } from "../../src/daemon/agent-desktop";

export function getAgentDesktopInstallDir(): string {
  if (process.env.OTTER_AGENT_DESKTOP_DIR?.trim()) {
    return process.env.OTTER_AGENT_DESKTOP_DIR.trim();
  }
  if (process.platform === "win32") {
    return process.env.LOCALAPPDATA
      ? path.join(process.env.LOCALAPPDATA, "Otter", "tools", "agent-desktop")
      : path.join(os.homedir(), ".otter", "tools", "agent-desktop");
  }
  return path.join(os.homedir(), ".otter", "tools", "agent-desktop");
}

async function findFileRecursive(dir: string, targetName: string, depth = 0): Promise<string | null> {
  if (depth > 4) return null;
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isFile() && entry.name.toLowerCase() === targetName.toLowerCase()) {
      return full;
    }
    if (entry.isDirectory()) {
      const nested = await findFileRecursive(full, targetName, depth + 1);
      if (nested) return nested;
    }
  }
  return null;
}

export async function setupAgentDesktop(): Promise<boolean> {
  console.log("[*] Checking agent-desktop installation...");
  const cmd = findAgentDesktopCommand();

  if (cmd) {
    const res = await executeCommand(`"${cmd}" --version`);
    const version = res.stdout?.trim() || "unknown";
    console.log(`[+] agent-desktop is installed at: ${cmd} (${version})`);
    return true;
  }

  const isWin = process.platform === "win32";
  const isMac = process.platform === "darwin";
  const binName = isWin ? "agent-desktop.exe" : "agent-desktop";
  const installDir = getAgentDesktopInstallDir();
  const destPath = path.join(installDir, binName);

  let targetTriple = "";
  if (isWin) {
    targetTriple = process.arch === "arm64" ? "aarch64-pc-windows-msvc" : "x86_64-pc-windows-msvc";
  } else if (isMac) {
    targetTriple = process.arch === "arm64" ? "aarch64-apple-darwin" : "x86_64-apple-darwin";
  } else {
    targetTriple = process.arch === "arm64" ? "aarch64-unknown-linux-gnu" : "x86_64-unknown-linux-gnu";
  }

  console.log(`[*] Downloading standalone agent-desktop (${targetTriple}) from GitHub Releases...`);
  try {
    await fs.mkdir(installDir, { recursive: true });
    const relRes = await fetch("https://api.github.com/repos/vercel-labs/agent-desktop/releases/latest", {
      headers: { "User-Agent": "otter-agent-desktop-setup" },
    });
    if (!relRes.ok) throw new Error(`GitHub API returned status ${relRes.status}`);
    const rel: any = await relRes.json();
    const asset = (rel.assets || []).find(
      (a: any) =>
        typeof a.name === "string" &&
        !a.name.includes("-ffi-") &&
        a.name.includes(targetTriple) &&
        (a.name.endsWith(".tar.gz") || a.name.endsWith(".zip"))
    );
    if (!asset) {
      throw new Error(`No matching release asset for ${targetTriple}`);
    }

    console.log(`[*] Fetching ${asset.name} (${(asset.size / (1024 * 1024)).toFixed(1)} MB)...`);
    const dlRes = await fetch(asset.browser_download_url);
    if (!dlRes.ok) throw new Error(`Failed to download ${asset.browser_download_url}`);
    const tempFile = path.join(installDir, asset.name);
    await fs.writeFile(tempFile, Buffer.from(await dlRes.arrayBuffer()));

    try {
      if (asset.name.endsWith(".tar.gz")) {
        const exitCode = await Bun.spawn(["tar", "-xzf", tempFile, "-C", installDir], {
          stdout: "ignore",
          stderr: "pipe",
        }).exited;
        if (exitCode !== 0) throw new Error(`tar extraction exited with ${exitCode}`);
      } else if (asset.name.endsWith(".zip")) {
        if (isWin) {
          const exitCode = await Bun.spawn(
            ["powershell", "-NoProfile", "-Command", `Expand-Archive -Path '${tempFile.replace(/'/g, "''")}' -DestinationPath '${installDir.replace(/'/g, "''")}' -Force`],
            { stdout: "ignore", stderr: "pipe" }
          ).exited;
          if (exitCode !== 0) throw new Error(`Expand-Archive exited with ${exitCode}`);
        } else {
          const exitCode = await Bun.spawn(["unzip", "-o", tempFile, "-d", installDir], {
            stdout: "ignore",
            stderr: "pipe",
          }).exited;
          if (exitCode !== 0) throw new Error(`unzip exited with ${exitCode}`);
        }
      }
    } finally {
      await fs.unlink(tempFile).catch(() => {});
    }

    const foundBin = await findFileRecursive(installDir, binName);
    if (foundBin && path.resolve(foundBin) !== path.resolve(destPath)) {
      await fs.copyFile(foundBin, destPath);
    }
    if (!isWin) {
      await fs.chmod(destPath, 0o755).catch(() => {});
    }
    await fs.access(destPath);
    console.log(`[+] Successfully installed standalone agent-desktop at: ${destPath}`);
    return true;
  } catch (err: any) {
    console.warn(`[!] GitHub standalone download failed: ${err.message}`);
  }

  console.log("[*] Falling back to global npm install: npm install -g agent-desktop ...");
  try {
    const res = await executeCommand("npm install -g agent-desktop");
    if (res.exitCode === 0) {
      console.log("[+] Successfully installed agent-desktop globally via npm!");
      return true;
    }
    console.warn(`[!] npm install returned exit code ${res.exitCode}: ${res.stderr || res.stdout}`);
  } catch (err: any) {
    console.warn(`[!] Auto-install failed: ${err.message}`);
  }

  console.log("[*] Manual install command: npm install -g agent-desktop");
  return false;
}

if (import.meta.main) {
  await setupAgentDesktop();
}
