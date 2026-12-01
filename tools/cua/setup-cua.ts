/**
 * Setup script for CUA (Computer-Use Agent from https://github.com/trycua/cua)
 * Downloads and sets up the latest stable Cua Driver & CUA SDK into Otter's tools/cua/ dir
 */
import * as fs from "node:fs/promises";
import * as path from "node:path";
import * as os from "node:os";

export function getCuaInstallDir(): string {
  if (process.env.OTTER_CUA_DIR?.trim()) {
    return process.env.OTTER_CUA_DIR.trim();
  }
  if (process.platform === "win32") {
    return process.env.LOCALAPPDATA
      ? path.join(process.env.LOCALAPPDATA, "Otter", "tools", "cua")
      : path.resolve("tools/cua");
  }
  return path.join(os.homedir(), ".otter", "tools", "cua");
}

async function copyFileFromTree(dir: string, fileName: string, destFile: string, depth = 0): Promise<boolean> {
  if (depth > 3) return false;
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return false;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isFile() && entry.name.toLowerCase() === fileName.toLowerCase()) {
      if (path.resolve(full) !== path.resolve(destFile)) {
        await fs.copyFile(full, destFile);
      }
      return true;
    }
    if (entry.isDirectory()) {
      if (await copyFileFromTree(full, fileName, destFile, depth + 1)) {
        return true;
      }
    }
  }
  return false;
}

export async function setupCua(): Promise<boolean> {
  const isWin = process.platform === "win32";
  const isMac = process.platform === "darwin";
  const ext = isMac ? "dylib" : (isWin ? "dll" : "so");
  const driverName = isWin ? "cua-driver.exe" : "cua-driver";
  const sdkName = `cua_driver_sdk.${ext}`;

  const cuaDir = getCuaInstallDir();
  await fs.mkdir(cuaDir, { recursive: true });

  const driverPath = path.join(cuaDir, driverName);
  const sdkPath = path.join(cuaDir, sdkName);

  // 1. Kiểm tra đã có sẵn trong thư mục cài đặt chưa
  let hasDriver = false;
  let hasSdk = false;
  try {
    await fs.access(driverPath);
    hasDriver = true;
  } catch {}
  try {
    await fs.access(sdkPath);
    hasSdk = true;
  } catch {}

  if (hasDriver && hasSdk) {
    console.log(`[+] CUA (Computer Use Agent) Runtime: OK (${cuaDir})`);
    return true;
  }

  // 2. Kiểm tra nếu đã có trong hệ thống Windows / Unix
  const systemCandidates = [
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, "Programs", "Cua", "cua-driver", "bin") : "",
    path.join(os.homedir(), ".cua-driver", "packages", "current"),
  ].filter(Boolean);

  for (const sysDir of systemCandidates) {
    try {
      const sysDriver = path.join(sysDir, driverName);
      const sysSdk = path.join(sysDir, sdkName);
      await fs.access(sysDriver);
      await fs.access(sysSdk);
      console.log(`[*] Copying CUA driver from system installation: ${sysDir}`);
      await fs.copyFile(sysDriver, driverPath);
      await fs.copyFile(sysSdk, sdkPath);
      if (isWin) {
        await fs.copyFile(path.join(sysDir, "cua-driver-uia.exe"), path.join(cuaDir, "cua-driver-uia.exe")).catch(() => {});
      }
      console.log(`[+] CUA Runtime successfully copied to ${cuaDir}`);
      return true;
    } catch {}
  }

  // 3. Tải từ GitHub Releases (https://github.com/trycua/cua)
  console.log(`[*] Fetching latest CUA Driver from https://github.com/trycua/cua ...`);
  try {
    const res = await fetch("https://api.github.com/repos/trycua/cua/releases?per_page=25", {
      headers: { "User-Agent": "otter-cua-setup" }
    });
    if (!res.ok) throw new Error(`GitHub API returned status ${res.status}`);
    const releases = await res.json();
    if (!Array.isArray(releases)) throw new Error("Invalid response from GitHub Releases");

    // Ưu tiên bản phát hành ổn định cua-driver-rs-v*, fallback sang bản nightly/cua-driver
    const driverRel =
      releases.find((r: any) => typeof r.tag_name === "string" && r.tag_name.startsWith("cua-driver-rs-v") && !r.prerelease) ||
      releases.find((r: any) => typeof r.tag_name === "string" && r.tag_name.includes("cua-driver"));
    if (!driverRel) throw new Error("Could not find CUA driver release tag");

    // Xác định asset tương ứng với nền tảng
    let targetPattern = "";
    if (isWin) {
      targetPattern = process.arch === "arm64" ? "windows-arm64" : "windows-x86_64";
    } else if (isMac) {
      targetPattern = process.arch === "arm64" ? "darwin-arm64" : "darwin-universal";
    } else {
      targetPattern = process.arch === "arm64" ? "linux-arm64" : "linux-x86_64";
    }

    const assets = Array.isArray(driverRel.assets) ? driverRel.assets : [];
    const isArchive = (name: string) =>
      typeof name === "string" && (name.endsWith(".zip") || name.endsWith(".tar.gz"));
    const asset =
      assets.find((a: any) => a.name?.includes(targetPattern) && !a.name.includes("-binary.") && isArchive(a.name)) ||
      assets.find((a: any) => a.name?.includes(targetPattern) && isArchive(a.name));

    if (!asset) {
      throw new Error(`No matching asset for ${targetPattern} in release ${driverRel.tag_name}`);
    }

    console.log(`[*] Downloading ${asset.name} (${(asset.size / (1024 * 1024)).toFixed(1)} MB) from ${driverRel.tag_name}...`);
    const dlRes = await fetch(asset.browser_download_url);
    if (!dlRes.ok) throw new Error(`Failed to download ${asset.browser_download_url}`);
    const buf = await dlRes.arrayBuffer();
    const tempFile = path.join(cuaDir, asset.name);
    await fs.writeFile(tempFile, Buffer.from(buf));

    console.log(`[*] Extracting ${asset.name} into ${cuaDir} ...`);
    try {
      if (asset.name.endsWith(".zip")) {
        if (isWin) {
          const exitCode = await Bun.spawn([
            "powershell",
            "-NoProfile",
            "-Command",
            `Expand-Archive -Path '${tempFile.replace(/'/g, "''")}' -DestinationPath '${cuaDir.replace(/'/g, "''")}' -Force`
          ], { stdout: "ignore", stderr: "pipe" }).exited;
          if (exitCode !== 0) throw new Error(`Expand-Archive exited with ${exitCode}`);
        } else {
          const exitCode = await Bun.spawn(["unzip", "-o", tempFile, "-d", cuaDir], { stdout: "ignore", stderr: "pipe" }).exited;
          if (exitCode !== 0) throw new Error(`unzip exited with ${exitCode}`);
        }
      } else if (asset.name.endsWith(".tar.gz")) {
        const exitCode = await Bun.spawn(["tar", "-xzf", tempFile, "-C", cuaDir], { stdout: "ignore", stderr: "pipe" }).exited;
        if (exitCode !== 0) throw new Error(`tar exited with ${exitCode}`);
      }
    } finally {
      await fs.unlink(tempFile).catch(() => {});
    }

    // Flatten các file nhị phân nếu nằm trong thư mục con sau khi giải nén
    await copyFileFromTree(cuaDir, driverName, driverPath);
    await copyFileFromTree(cuaDir, sdkName, sdkPath);
    if (isWin) {
      await copyFileFromTree(cuaDir, "cua-driver-uia.exe", path.join(cuaDir, "cua-driver-uia.exe"));
    } else {
      await fs.chmod(driverPath, 0o755).catch(() => {});
    }

    await fs.access(driverPath);
    console.log(`[+] CUA (Computer Use Agent) successfully installed in ${cuaDir}!`);
    return true;
  } catch (err: any) {
    console.warn(`[!] Auto-setup of CUA failed: ${err.message}`);
    console.log(`[*] To manually install CUA driver, visit: https://github.com/trycua/cua`);
    if (isWin) {
      console.log(`    Or run in PowerShell: irm https://cua.ai/driver/install.ps1 | iex`);
    } else {
      console.log(`    Or run in Terminal: curl -fsSL https://cua.ai/driver/install.sh | sh`);
    }
    return false;
  }
}

if (import.meta.main) {
  await setupCua();
}

