import * as fs from "node:fs";
import * as path from "node:path";
import * as crypto from "node:crypto";
import * as zlib from "node:zlib";

function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 32) || "ext"
  );
}

export interface InspectedExtensionMeta {
  name: string;
  version: string;
  manifestVersion: number;
  description: string;
}

export function inspectExtensionDirectory(extDir: string): InspectedExtensionMeta {
  const manifestPath = path.join(extDir, "manifest.json");
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Thư mục không chứa manifest.json: ${extDir}`);
  }
  const raw = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  let name = String(raw.name ?? path.basename(extDir));
  if (name.startsWith("__MSG_")) {
    name = path.basename(extDir);
  }
  const version = String(raw.version ?? "1.0.0");
  const manifestVersion = Number(raw.manifest_version ?? 3);
  let description = String(raw.description ?? "");
  if (description.startsWith("__MSG_")) {
    description = "";
  }
  return {
    name,
    version,
    manifestVersion,
    description,
  };
}

function findManifestDir(rootDir: string, depth = 0): string | null {
  if (fs.existsSync(path.join(rootDir, "manifest.json"))) {
    return rootDir;
  }
  if (depth >= 2) return null;
  const entries = fs.readdirSync(rootDir, { withFileTypes: true });
  for (const e of entries) {
    if (e.isDirectory()) {
      const found = findManifestDir(path.join(rootDir, e.name), depth + 1);
      if (found) return found;
    }
  }
  return null;
}

export function importExtensionFromFolder(
  srcDir: string,
  extensionsRootDir: string,
): InspectedExtensionMeta & { path: string } {
  const resolvedSrc = path.resolve(srcDir);
  const inspected = inspectExtensionDirectory(resolvedSrc);
  fs.mkdirSync(extensionsRootDir, { recursive: true });
  const destName = `${slugify(inspected.name)}-${crypto.randomBytes(3).toString("hex")}`;
  const destDir = path.join(extensionsRootDir, destName);
  fs.cpSync(resolvedSrc, destDir, { recursive: true });
  return {
    ...inspected,
    path: destDir,
  };
}

const MAX_ZIP_ENTRIES = 2000;
const MAX_ZIP_UNCOMPRESSED_BYTES = 100 * 1024 * 1024;

function validateSafeZipEntryPath(entryName: string, targetRoot: string): string {
  const normalized = entryName.replace(/\\/g, "/");
  if (
    !normalized ||
    normalized.startsWith("/") ||
    /^[A-Za-z]:/.test(normalized) ||
    normalized.split("/").some((seg) => seg === "..")
  ) {
    throw new Error(`Từ chối entry ZIP không an toàn (Zip Slip): ${entryName}`);
  }
  const resolvedRoot = path.resolve(targetRoot);
  const resolvedTarget = path.resolve(resolvedRoot, normalized);
  if (resolvedTarget !== resolvedRoot && !resolvedTarget.startsWith(resolvedRoot + path.sep)) {
    throw new Error(`Từ chối entry ZIP vượt ngoài thư mục đích: ${entryName}`);
  }
  return resolvedTarget;
}

/**
 * Pure-Node ZIP extractor supporting Store (0) and Deflate (8) with strict Zip-Slip & size guards.
 */
function safeExtractZipBuffer(buf: Buffer, destDir: string): void {
  // Locate End of Central Directory (EOCD: 0x06054b50)
  let eocdOffset = -1;
  const minOffset = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error("File ZIP không hợp lệ (không tìm thấy EOCD).");
  }

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  if (totalEntries > MAX_ZIP_ENTRIES) {
    throw new Error(`File ZIP chứa quá nhiều tệp (${totalEntries} > ${MAX_ZIP_ENTRIES}).`);
  }

  let cursor = cdOffset;
  let totalUncompressed = 0;

  for (let idx = 0; idx < totalEntries; idx++) {
    if (cursor + 46 > buf.length || buf.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error("Cấu trúc Central Directory của ZIP bị lỗi.");
    }
    const method = buf.readUInt16LE(cursor + 10);
    const compressedSize = buf.readUInt32LE(cursor + 20);
    const uncompressedSize = buf.readUInt32LE(cursor + 24);
    const nameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const localHeaderOffset = buf.readUInt32LE(cursor + 42);

    const nameBytes = buf.subarray(cursor + 46, cursor + 46 + nameLen);
    const entryName = nameBytes.toString("utf8");
    cursor += 46 + nameLen + extraLen + commentLen;

    totalUncompressed += uncompressedSize;
    if (totalUncompressed > MAX_ZIP_UNCOMPRESSED_BYTES) {
      throw new Error("Tổng dung lượng giải nén ZIP vượt quá giới hạn 100MB.");
    }

    const targetPath = validateSafeZipEntryPath(entryName, destDir);
    if (entryName.endsWith("/") || entryName.endsWith("\\")) {
      fs.mkdirSync(targetPath, { recursive: true });
      continue;
    }

    if (localHeaderOffset + 30 > buf.length || buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new Error(`Local header ZIP không hợp lệ cho ${entryName}`);
    }
    const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > buf.length) {
      throw new Error(`Dữ liệu nén ZIP bị cắt cụt cho ${entryName}`);
    }

    const compressed = buf.subarray(dataStart, dataEnd);
    let content: Buffer;
    if (method === 0) {
      content = compressed;
    } else if (method === 8) {
      content = zlib.inflateRawSync(compressed);
    } else {
      throw new Error(`Phương thức nén ZIP không được hỗ trợ (method ${method}) ở ${entryName}`);
    }

    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, content);
  }
}

export function importExtensionFromZip(
  zipFilePath: string,
  extensionsRootDir: string,
): InspectedExtensionMeta & { path: string } {
  const resolvedZip = path.resolve(zipFilePath);
  if (!fs.existsSync(resolvedZip)) {
    throw new Error(`Không tìm thấy file ZIP: ${zipFilePath}`);
  }
  fs.mkdirSync(extensionsRootDir, { recursive: true });
  const tempExtractDir = path.join(extensionsRootDir, `.tmp-${crypto.randomBytes(4).toString("hex")}`);
  fs.mkdirSync(tempExtractDir, { recursive: true });

  try {
    const buf = fs.readFileSync(resolvedZip);
    safeExtractZipBuffer(buf, tempExtractDir);

    const manifestDir = findManifestDir(tempExtractDir);
    if (!manifestDir) {
      throw new Error("File ZIP không chứa manifest.json của Chrome Extension.");
    }
    const inspected = inspectExtensionDirectory(manifestDir);
    const destName = `${slugify(inspected.name)}-${crypto.randomBytes(3).toString("hex")}`;
    const destDir = path.join(extensionsRootDir, destName);
    fs.cpSync(manifestDir, destDir, { recursive: true });
    return {
      ...inspected,
      path: destDir,
    };
  } finally {
    try {
      fs.rmSync(tempExtractDir, { recursive: true, force: true });
    } catch {}
  }
}

export function removeManagedExtensionFolder(extPath: string, extensionsRootDir: string): void {
  try {
    const resolvedExt = path.resolve(extPath);
    const resolvedRoot = path.resolve(extensionsRootDir);
    if (resolvedExt.startsWith(resolvedRoot + path.sep)) {
      fs.rmSync(resolvedExt, { recursive: true, force: true });
    }
  } catch {}
}
