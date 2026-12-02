import { describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as http from "node:http";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import * as zlib from "node:zlib";
import { Database } from "bun:sqlite";
import {
  buildDeviceFingerprintInjectionScript,
  computeWindowLayout,
  createGroup,
  createProfile,
  cloneProfile,
  deleteExtension,
  deleteGroup,
  deleteProfiles,
  getProfile,
  importExtensionFromFolder,
  importExtensionFromZip,
  isBrandedChrome137Plus,
  listExtensions,
  listGroups,
  listProfiles,
  listVirtualDevicePresets,
  LocalProxyBridge,
  moveProfilesToGroup,
  parseProxyString,
  prepareProfileChromeIdentity,
  removeManagedExtensionFolder,
  toggleExtensionDefault,
  toPublicProxy,
  updateGroup,
  updateProfile,
  upsertExtension,
  VIRTUAL_DEVICE_PRESETS,
} from "../src/daemon/browser-manager";
import { executeBrowserManagerTool } from "../src/daemon/tools";

/** Builds a minimal valid uncompressed/deflated ZIP buffer in memory for testing. */
function buildTestZip(entries: Array<{ name: string; content: string; deflate?: boolean }>): Buffer {
  const localParts: Buffer[] = [];
  const cdParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const rawBuf = Buffer.from(entry.content, "utf8");
    const method = entry.deflate ? 8 : 0;
    const compBuf = entry.deflate ? zlib.deflateRawSync(rawBuf) : rawBuf;

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(0, 14); // crc ignored by test extractor
    local.writeUInt32LE(compBuf.length, 18);
    local.writeUInt32LE(rawBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);

    const cd = Buffer.alloc(46 + nameBuf.length);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0, 8);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt16LE(0, 12);
    cd.writeUInt16LE(0, 14);
    cd.writeUInt32LE(0, 16);
    cd.writeUInt32LE(compBuf.length, 20);
    cd.writeUInt32LE(rawBuf.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt16LE(0, 30);
    cd.writeUInt16LE(0, 32);
    cd.writeUInt16LE(0, 34);
    cd.writeUInt16LE(0, 36);
    cd.writeUInt32LE(0, 38);
    cd.writeUInt32LE(offset, 42);
    nameBuf.copy(cd, 46);

    localParts.push(local, compBuf);
    cdParts.push(cd);
    offset += local.length + compBuf.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

function createTempSchemaDb(): Database {
  const db = new Database(":memory:");
  db.run(`
    CREATE TABLE browser_groups (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      color TEXT NOT NULL DEFAULT '#10b981',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE browser_profiles (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      group_id TEXT,
      notes TEXT NOT NULL DEFAULT '',
      startup_url TEXT NOT NULL DEFAULT '',
      browser_path TEXT NOT NULL DEFAULT '',
      proxy_json TEXT NOT NULL DEFAULT '{}',
      emulation_json TEXT NOT NULL DEFAULT '{}',
      extension_ids_json TEXT NOT NULL DEFAULT '[]',
      use_default_extensions INTEGER NOT NULL DEFAULT 1,
      last_opened_at INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE browser_extensions (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      version TEXT NOT NULL DEFAULT '1.0.0',
      manifest_version INTEGER NOT NULL DEFAULT 3,
      description TEXT NOT NULL DEFAULT '',
      path TEXT NOT NULL UNIQUE,
      enabled_by_default INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
  `);
  return db;
}

describe("browser-manager: proxy parsing & public masking", () => {
  it("parses standard HTTP/SOCKS5/colon formats and rejects invalid input", () => {
    expect(parseProxyString("none").type).toBe("none");
    expect(parseProxyString("direct").type).toBe("none");

    const p1 = parseProxyString("1.2.3.4:8080");
    expect(p1).toMatchObject({ type: "http", host: "1.2.3.4", port: 8080, username: "", password: "" });

    const p2 = parseProxyString("1.2.3.4:8080:myuser:my:pass");
    expect(p2).toMatchObject({ type: "http", host: "1.2.3.4", port: 8080, username: "myuser", password: "my:pass" });

    const p3 = parseProxyString("socks5://alice:s3cr3t@10.0.0.5:1080");
    expect(p3).toMatchObject({ type: "socks5", host: "10.0.0.5", port: 1080, username: "alice", password: "s3cr3t" });

    const pub = toPublicProxy(p3) as any;
    expect(pub.password).toBeUndefined();
    expect(pub.hasPassword).toBe(true);
    expect(pub.summary).toBe("SOCKS5://alice:***@10.0.0.5:1080");

    expect(() => parseProxyString("invalid-proxy-string")).toThrow();
    expect(() => parseProxyString("1.2.3.4:99999")).toThrow();
  });
});

describe("browser-manager: LocalProxyBridge end-to-end", () => {
  it("forwards HTTP & CONNECT through authenticated HTTP upstream proxy", async () => {
    let sawAuth = "";
    const targetServer = http.createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end("hello-target");
    });
    await new Promise<void>((r) => targetServer.listen(0, "127.0.0.1", () => r()));
    const targetPort = (targetServer.address() as net.AddressInfo).port;

    const upstream = http.createServer((req, res) => {
      sawAuth = String(req.headers["proxy-authorization"] ?? "");
      if (sawAuth !== `Basic ${Buffer.from("u1:p1").toString("base64")}`) {
        res.writeHead(407);
        res.end("Proxy Auth Required");
        return;
      }
      const fwd = http.request(
        { host: "127.0.0.1", port: targetPort, path: "/", method: req.method },
        (upRes) => {
          res.writeHead(upRes.statusCode ?? 200, upRes.headers);
          upRes.pipe(res);
        },
      );
      req.pipe(fwd);
    });
    upstream.on("connect", (req, clientSock, head) => {
      sawAuth = String(req.headers["proxy-authorization"] ?? "");
      if (sawAuth !== `Basic ${Buffer.from("u1:p1").toString("base64")}`) {
        clientSock.write("HTTP/1.1 407 Proxy Auth Required\r\n\r\n");
        clientSock.destroy();
        return;
      }
      const [, portStr] = (req.url ?? "").split(":");
      const remote = net.connect({ host: "127.0.0.1", port: Number(portStr) }, () => {
        clientSock.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (head.length > 0) remote.write(head);
        remote.pipe(clientSock);
        clientSock.pipe(remote);
      });
      remote.on("error", () => clientSock.destroy());
      clientSock.on("error", () => remote.destroy());
    });
    await new Promise<void>((r) => upstream.listen(0, "127.0.0.1", () => r()));
    const upstreamPort = (upstream.address() as net.AddressInfo).port;

    const bridge = new LocalProxyBridge({
      type: "http",
      host: "127.0.0.1",
      port: upstreamPort,
      username: "u1",
      password: "p1",
    });

    try {
      const localPort = await bridge.start();
      const httpBody = await new Promise<string>((resolve, reject) => {
        const req = http.request(
          { host: "127.0.0.1", port: localPort, path: `http://127.0.0.1:${targetPort}/`, method: "GET" },
          (res) => {
            const chunks: Buffer[] = [];
            res.on("data", (c: Buffer) => chunks.push(c));
            res.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
          },
        );
        req.on("error", reject);
        req.end();
      });
      expect(httpBody).toBe("hello-target");
      expect(sawAuth).toBe(`Basic ${Buffer.from("u1:p1").toString("base64")}`);

      // Test CONNECT tunnel
      const connectResult = await new Promise<string>((resolve, reject) => {
        const sock = net.connect({ host: "127.0.0.1", port: localPort }, () => {
          sock.write(`CONNECT 127.0.0.1:${targetPort} HTTP/1.1\r\nHost: 127.0.0.1:${targetPort}\r\n\r\n`);
        });
        let stage = 0;
        let buf = "";
        sock.on("data", (chunk) => {
          buf += chunk.toString("utf8");
          if (stage === 0 && buf.includes("200 Connection Established\r\n\r\n")) {
            stage = 1;
            buf = "";
            sock.write(`GET / HTTP/1.1\r\nHost: 127.0.0.1:${targetPort}\r\nConnection: close\r\n\r\n`);
          } else if (stage === 1 && buf.includes("hello-target")) {
            sock.destroy();
            resolve(buf);
          }
        });
        sock.on("error", reject);
      });
      expect(connectResult).toContain("hello-target");
    } finally {
      await bridge.stop();
      await new Promise<void>((r) => upstream.close(() => r()));
      await new Promise<void>((r) => targetServer.close(() => r()));
    }
  });

  it("tunnels CONNECT through authenticated SOCKS5 upstream server (RFC 1928/1929)", async () => {
    const targetServer = http.createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end("hello-socks5");
    });
    await new Promise<void>((r) => targetServer.listen(0, "127.0.0.1", () => r()));
    const targetPort = (targetServer.address() as net.AddressInfo).port;

    const socksServer = net.createServer((client) => {
      let step = 0;
      let targetSock: net.Socket | null = null;
      client.on("data", (data) => {
        if (step === 0) {
          // Greeting -> choose username/password auth (0x02)
          expect(data[0]).toBe(0x05);
          step = 1;
          client.write(Buffer.from([0x05, 0x02]));
        } else if (step === 1) {
          // Auth subnegotiation
          const uLen = data[1]!;
          const user = data.subarray(2, 2 + uLen).toString("utf8");
          const pLen = data[2 + uLen]!;
          const pass = data.subarray(3 + uLen, 3 + uLen + pLen).toString("utf8");
          expect(user).toBe("suser");
          expect(pass).toBe("spass");
          step = 2;
          client.write(Buffer.from([0x01, 0x00]));
        } else if (step === 2) {
          // CONNECT request (ATYP=0x03 domain)
          const dLen = data[4]!;
          const host = data.subarray(5, 5 + dLen).toString("utf8");
          const port = data.readUInt16BE(5 + dLen);
          step = 3;
          targetSock = net.connect({ host, port }, () => {
            client.write(Buffer.from([0x05, 0x00, 0x00, 0x01, 127, 0, 0, 1, 0, 0]));
          });
          targetSock.pipe(client);
          targetSock.on("error", () => client.destroy());
        } else if (targetSock) {
          targetSock.write(data);
        }
      });
      client.on("error", () => targetSock?.destroy());
    });
    await new Promise<void>((r) => socksServer.listen(0, "127.0.0.1", () => r()));
    const socksPort = (socksServer.address() as net.AddressInfo).port;

    const bridge = new LocalProxyBridge({
      type: "socks5",
      host: "127.0.0.1",
      port: socksPort,
      username: "suser",
      password: "spass",
    });

    try {
      const localPort = await bridge.start();
      const body = await new Promise<string>((resolve, reject) => {
        const sock = net.connect({ host: "127.0.0.1", port: localPort }, () => {
          sock.write(`CONNECT 127.0.0.1:${targetPort} HTTP/1.1\r\nHost: 127.0.0.1:${targetPort}\r\n\r\n`);
        });
        let stage = 0;
        let buf = "";
        sock.on("data", (chunk) => {
          buf += chunk.toString("utf8");
          if (stage === 0 && buf.includes("200 Connection Established\r\n\r\n")) {
            stage = 1;
            buf = "";
            sock.write(`GET / HTTP/1.1\r\nHost: 127.0.0.1:${targetPort}\r\nConnection: close\r\n\r\n`);
          } else if (stage === 1 && buf.includes("hello-socks5")) {
            sock.destroy();
            resolve(buf);
          }
        });
        sock.on("error", reject);
      });
      expect(body).toContain("hello-socks5");
    } finally {
      await bridge.stop();
      await new Promise<void>((r) => socksServer.close(() => r()));
      await new Promise<void>((r) => targetServer.close(() => r()));
    }
  });
});

describe("browser-manager: window arranger, chrome identity, detector", () => {
  it("computes auto, grid, and cascade layouts cleanly", () => {
    const area = { x: 0, y: 0, width: 1920, height: 1040 };
    const r4 = computeWindowLayout(4, area, { mode: "auto", gap: 8, padding: 8 });
    expect(r4.length).toBe(4);
    expect(r4[0]).toEqual({ left: 8, top: 8, width: 948, height: 508 });
    expect(r4[3]!.left).toBe(964);
    expect(r4[3]!.top).toBe(524);

    const grid3 = computeWindowLayout(5, area, { mode: "grid", cols: 3, gap: 10, padding: 10 });
    expect(grid3.length).toBe(5);
    expect(grid3[2]!.left).toBeGreaterThan(grid3[1]!.left);
    expect(grid3[3]!.top).toBeGreaterThan(grid3[0]!.top);

    const casc = computeWindowLayout(3, area, { mode: "cascade", padding: 10 });
    expect(casc[1]!.left - casc[0]!.left).toBe(38);
    expect(casc[1]!.top - casc[0]!.top).toBe(34);
  });

  it("prepares Chrome identity and clears dirty-exit restore bar", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "otter-bm-id-"));
    try {
      prepareProfileChromeIdentity(tmp, "Shopee 01");
      const prefs = JSON.parse(fs.readFileSync(path.join(tmp, "Default", "Preferences"), "utf8"));
      expect(prefs.profile.name).toBe("Otter | Shopee 01");
      expect(prefs.profile.exit_type).toBe("Normal");
      expect(prefs.profile.exited_cleanly).toBe(true);

      const localState = JSON.parse(fs.readFileSync(path.join(tmp, "Local State"), "utf8"));
      expect(localState.profile.info_cache.Default.name).toBe("Otter | Shopee 01");
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("identifies branded Chrome 137+ vs Chromium/Edge/Brave", () => {
    expect(isBrandedChrome137Plus("C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", "138.0.7204.1")).toBe(true);
    expect(isBrandedChrome137Plus("C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", "136.0.7103.93")).toBe(false);
    expect(isBrandedChrome137Plus("C:\\Users\\x\\AppData\\Local\\Chromium\\Application\\chrome.exe", "140.0.0.0")).toBe(false);
    expect(isBrandedChrome137Plus("C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe", "140.0.0.0")).toBe(false);
  });
});

describe("browser-manager: extensions import & Zip-Slip defense", () => {
  it("imports valid folder & deflated ZIP, and rejects Zip Slip payloads", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "otter-bm-ext-"));
    try {
      const extSrc = path.join(tmp, "src-ext");
      const extRoot = path.join(tmp, "managed");
      fs.mkdirSync(extSrc, { recursive: true });
      fs.writeFileSync(
        path.join(extSrc, "manifest.json"),
        JSON.stringify({ name: "Test Ext", version: "1.2.3", manifest_version: 3, description: "Demo" }),
      );

      const importedFolder = importExtensionFromFolder(extSrc, extRoot);
      expect(importedFolder.name).toBe("Test Ext");
      expect(fs.existsSync(path.join(importedFolder.path, "manifest.json"))).toBe(true);
      removeManagedExtensionFolder(importedFolder.path, extRoot);
      expect(fs.existsSync(importedFolder.path)).toBe(false);

      const goodZipPath = path.join(tmp, "good.zip");
      fs.writeFileSync(
        goodZipPath,
        buildTestZip([
          {
            name: "myext/manifest.json",
            content: JSON.stringify({ name: "Zip Ext", version: "2.0.0", manifest_version: 3 }),
            deflate: true,
          },
          { name: "myext/bg.js", content: "console.log('ok');", deflate: true },
        ]),
      );
      const importedZip = importExtensionFromZip(goodZipPath, extRoot);
      expect(importedZip.name).toBe("Zip Ext");
      expect(fs.existsSync(path.join(importedZip.path, "bg.js"))).toBe(true);

      const evilZipPath = path.join(tmp, "evil.zip");
      fs.writeFileSync(
        evilZipPath,
        buildTestZip([{ name: "../../evil.txt", content: "pwned" }]),
      );
      expect(() => importExtensionFromZip(evilZipPath, extRoot)).toThrow(/Zip Slip|không an toàn/i);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe("browser-manager: SQLite store CRUD & MCP tool dispatcher", () => {
  it("seeds groups, protects proxy passwords, clones/deletes profiles, and prunes deleted extensions", () => {
    const db = createTempSchemaDb();
    const tmpProfiles = fs.mkdtempSync(path.join(os.tmpdir(), "otter-bm-prof-"));
    try {
      const groups = listGroups(db);
      expect(groups.length).toBe(3);

      const grp = createGroup("Ads Team", "#ef4444", db);
      expect(updateGroup(grp.id, { name: "Ads Team Pro" }, db).name).toBe("Ads Team Pro");

      const ext = upsertExtension(
        {
          name: "Cookie Helper",
          version: "1.0.0",
          manifestVersion: 3,
          description: "",
          path: path.join(tmpProfiles, "ext-1"),
          enabledByDefault: false,
        },
        db,
      );
      expect(toggleExtensionDefault(ext.id, true, db)?.enabledByDefault).toBe(true);

      const created = createProfile(
        {
          name: "FB 01",
          groupId: grp.id,
          proxy: "socks5://user1:topsecret@1.2.3.4:1080",
          extensionIds: [ext.id],
        },
        db,
      );
      expect(created.proxy.hasPassword).toBe(true);
      expect((created.proxy as any).password).toBeUndefined();

      // Updating without supplying password preserves stored password
      const updated = updateProfile(
        created.id,
        {
          name: "FB 01 Updated",
          proxy: { type: "socks5", host: "1.2.3.4", port: 1080, username: "user1", password: "" },
        },
        db,
      );
      expect(updated.proxy.hasPassword).toBe(true);
      expect(getProfile(created.id, db)?.proxy.password).toBe("topsecret");

      // Updating with string proxy omitting password also preserves stored password
      const updatedStr = updateProfile(
        created.id,
        {
          proxy: "socks5://1.2.3.4:1080:user1:",
          keepExistingPassword: true,
        },
        db,
      );
      expect(updatedStr.proxy.hasPassword).toBe(true);
      expect(getProfile(created.id, db)?.proxy.password).toBe("topsecret");

      const cloned = cloneProfile(created.id, db);
      expect(cloned.name).toBe("FB 01 Updated (Copy)");
      expect(listProfiles(grp.id, db).length).toBe(2);

      // Deleting extension removes its ID from profiles
      deleteExtension(ext.id, db);
      expect(listExtensions(db).length).toBe(0);
      expect(getProfile(created.id, db)?.extensionIds).toEqual([]);

      // Deleting group moves profiles back to grp-default
      deleteGroup(grp.id, db);
      expect(getProfile(created.id, db)?.groupId).toBe("grp-default");

      moveProfilesToGroup([cloned.id], "grp-work", db);
      expect(getProfile(cloned.id, db)?.groupId).toBe("grp-work");

      // Delete profile removes disk folder too
      const profDir = path.join(tmpProfiles, created.id);
      fs.mkdirSync(profDir, { recursive: true });
      fs.writeFileSync(path.join(profDir, "dummy"), "x");
      expect(deleteProfiles([created.id, cloned.id], true, db, tmpProfiles)).toBe(2);
      expect(fs.existsSync(profDir)).toBe(false);
    } finally {
      db.close();
      fs.rmSync(tmpProfiles, { recursive: true, force: true });
    }
  });

  it("dispatches browser_mgr_* MCP tool actions cleanly", async () => {
    const det = await executeBrowserManagerTool("browser_mgr_detect_browsers");
    expect(det.ok).toBe(true);
    expect(Array.isArray(det.browsers)).toBe(true);
    expect(Array.isArray(det.displays)).toBe(true);

    const run = await executeBrowserManagerTool("browser_mgr_running");
    expect(run.ok).toBe(true);
    expect(Array.isArray(run.running)).toBe(true);

    const dev = await executeBrowserManagerTool("browser_mgr_devices", { action: "list" });
    expect(dev.ok).toBe(true);
    expect(dev.devices.length).toBe(24);
  });

  it("assigns distinct virtual devices & noiseSeeds across consecutive profiles and clones", () => {
    const db = createTempSchemaDb();
    try {
      expect(VIRTUAL_DEVICE_PRESETS.length).toBe(24);
      expect(listVirtualDevicePresets("macos").length).toBe(6);

      const created = Array.from({ length: 5 }, (_, idx) =>
        createProfile({ name: `Device ${idx + 1}` }, db),
      );
      const presetIds = new Set(created.map((p) => p.emulation.devicePresetId));
      const seeds = new Set(created.map((p) => p.emulation.noiseSeed));
      expect(presetIds.size).toBe(5);
      expect(seeds.size).toBe(5);

      const cloned = cloneProfile(created[0]!.id, db);
      expect(cloned.emulation.noiseSeed).not.toBe(created[0]!.emulation.noiseSeed);
      expect(cloned.emulation.devicePresetId).not.toBe(created[0]!.emulation.devicePresetId);

      const script = buildDeviceFingerprintInjectionScript(created[0]!.emulation);
      expect(() => new Function(script)).not.toThrow();
    } finally {
      db.close();
    }
  });
});
