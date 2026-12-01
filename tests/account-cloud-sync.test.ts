import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { Database } from "bun:sqlite";
import { initDatabase } from "../src/daemon/db";
import {
  buildMemoryContextSummary,
  deleteMemory,
  listMemories,
  saveMemory,
  searchMemories,
  togglePinMemory,
} from "../src/daemon/ai-memory";
import { saveBookmark, listBookmarks } from "../src/daemon/bookmarks";
import { saveCustomCommand } from "../src/daemon/custom-commands";
import {
  deleteSkillLink,
  listSkillLinks,
  recordSkillUsage,
  togglePinSkillLink,
  upsertSkillLink,
} from "../src/daemon/skill-links";
import { getToolPrefBoostMap, listToolPrefs, recordToolUsage, togglePinTool } from "../src/daemon/tool-prefs";
import { searchToolsInCatalog, type ToolCatalogEntry } from "../src/daemon/tool-catalog";
import {
  decodeFirebaseUidFromJwt,
  mergeSyncedCollections,
  setCloudFetchForTests,
  setSyncMeta,
  syncAllWithCloud,
} from "../src/daemon/account-cloud";
import {
  ensureAccountCloudTables,
  getSyncBundleWithFallback,
  getUserBlobWithFallback,
  setFirestoreAdapterForTests,
  upsertUserBlobWithMirror,
  type FirestoreSyncDoc,
} from "../src/server/account-cloud";
import { createMcpServer } from "../src/daemon/mcp";
import { handleMemoryRoutes } from "../src/daemon/routes/memory-routes";

function makeFakeJwt(uid: string): string {
  const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify({ user_id: uid, sub: uid })).toString("base64url");
  return `${header}.${payload}.sig`;
}

describe("Otter Account Cloud Sync (Dual-Storage, Memory, Skills, Tools)", () => {
  let db: Database;

  beforeEach(() => {
    process.env.OTTER_DISABLE_AUTO_SYNC = "1";
    db = initDatabase(":memory:");
  });

  afterEach(() => {
    setCloudFetchForTests(null);
    setFirestoreAdapterForTests(null);
    try {
      db.close();
    } catch {}
  });

  it("merges collections with newer-wins, soft-delete tombstones, and max useCount", () => {
    const local = [
      { id: "1", name: "alpha", updatedAt: 100, useCount: 5, deletedAt: null },
      { id: "2", name: "beta", updatedAt: 200, useCount: 1, deletedAt: 200 }, // deleted locally newer
      { id: "3", name: "local-only", updatedAt: 150, useCount: 2, deletedAt: null },
    ];
    const remote = [
      { id: "1-r", name: "alpha", updatedAt: 120, useCount: 3, deletedAt: null }, // remote newer
      { id: "2-r", name: "beta", updatedAt: 150, useCount: 9, deletedAt: null }, // stale active
      { id: "4-r", name: "remote-only", updatedAt: 300, useCount: 4, deletedAt: null },
    ];

    const res = mergeSyncedCollections(
      local,
      remote,
      (x) => x.name,
      (winner, loser) => ({ ...winner, useCount: Math.max(winner.useCount, loser.useCount) })
    );

    expect(res.localChanged).toBeTrue();
    expect(res.remoteChanged).toBeTrue();

    const byName = new Map(res.merged.map((i) => [i.name, i]));
    expect(byName.get("alpha")?.useCount).toBe(5); // max useCount preserved
    expect(byName.get("alpha")?.updatedAt).toBe(120);
    expect(byName.get("beta")?.deletedAt).toBe(200); // tombstone NOT resurrected
    expect(byName.has("local-only")).toBeTrue();
    expect(byName.has("remote-only")).toBeTrue();
  });

  it("mirrors structured JSON to Firestore and recovers when SQLite is empty", async () => {
    const serverDb = new Database(":memory:");
    ensureAccountCloudTables(serverDb);

    const store = new Map<string, FirestoreSyncDoc>();
    setFirestoreAdapterForTests({
      isAvailable: () => true,
      async writeDoc(uid, kind, doc) {
        store.set(`${uid}/${kind}`, doc);
        return true;
      },
      async readDoc(uid, kind) {
        return store.get(`${uid}/${kind}`) ?? null;
      },
      async readAllDocs(uid) {
        const out: FirestoreSyncDoc[] = [];
        for (const [k, v] of store.entries()) {
          if (k.startsWith(`${uid}/`)) out.push(v);
        }
        return out;
      },
    });

    // 1. Write AI memory + MCP config (with secret that must be redacted)
    const memWrite = await upsertUserBlobWithMirror(
      serverDb,
      "uid-alice",
      "sync.ai_memories",
      JSON.stringify({ version: 1, items: [{ id: "m1", title: "Rule 1", content: "Use pnpm" }] }),
      false
    );
    expect(memWrite.firestoreMirrored).toBeTrue();

    await upsertUserBlobWithMirror(
      serverDb,
      "uid-alice",
      "config.mcp",
      JSON.stringify({
        mcpServers: {
          mySrv: {
            url: "https://example.com/mcp",
            env: { SECRET_KEY: "super-secret" },
            headers: { Authorization: "Bearer secret-token" },
          },
        },
      }),
      false
    );

    // Check Firestore has structured JSON & secrets redacted
    const fsMem = store.get("uid-alice/sync.ai_memories");
    expect(fsMem?.schema_version).toBe(1);
    expect((fsMem?.data as any)?.items?.[0]?.title).toBe("Rule 1");

    const fsMcp = store.get("uid-alice/config.mcp");
    expect((fsMcp?.data as any)?.mcpServers?.mySrv?.env?.SECRET_KEY).toBe("${REDACTED}");
    expect((fsMcp?.data as any)?.mcpServers?.mySrv?.headers?.Authorization).toBe("${REDACTED}");

    // 2. Simulate wiped SQLite on VPS -> recover from Firestore
    const freshDb = new Database(":memory:");
    ensureAccountCloudTables(freshDb);

    const recoveredBlob = await getUserBlobWithFallback(freshDb, "uid-alice", "sync.ai_memories");
    expect(recoveredBlob).not.toBeNull();
    expect(JSON.parse(recoveredBlob!.payload).items[0].title).toBe("Rule 1");

    const bundle = await getSyncBundleWithFallback(freshDb, "uid-alice");
    expect(bundle["sync.ai_memories"]).toBeDefined();
    expect(bundle["config.mcp"]).toBeDefined();

    serverDb.close();
    freshDb.close();
  });

  it("supports AI Memory CRUD, relevance search, soft-delete, and context summary", () => {
    const m1 = saveMemory(db, {
      title: "Dùng pnpm cho JS/TS",
      content: "Luôn dùng pnpm thay cho npm hoặc yarn.",
      category: "rule",
      tags: ["nodejs", "pnpm"],
      pinned: true,
    });
    const m2 = saveMemory(db, {
      title: "Ghi chú tạm",
      content: "Kiểm tra port 1993 khi debug daemon.",
      category: "note",
      pinned: false,
    });

    expect(listMemories(db).total).toBe(2);
    const hits = searchMemories(db, "pnpm");
    expect(hits.length).toBe(1);
    expect(hits[0].id).toBe(m1.id);

    const toggled = togglePinMemory(db, m2.id, true);
    expect(toggled?.pinned).toBeTrue();

    expect(deleteMemory(db, m2.id)).toBeTrue();
    expect(listMemories(db).total).toBe(1);

    saveBookmark(db, { url: "https://pnpm.io", title: "pnpm docs", tags: ["pnpm"] });
    upsertSkillLink(db, { name: "writing-plans", repoUrl: "https://github.com/test/writing-plans", pinned: true });
    recordToolUsage(db, "memory_save", "otter_core", "skills");
    saveCustomCommand(db, { slash: "/check", title: "Check", promptTemplate: "Check all", isPinned: true });

    const ctx = buildMemoryContextSummary(db);
    expect(ctx.memories.length).toBe(1);
    expect(ctx.skillLinks.length).toBe(1);
    expect(ctx.toolPrefs.length).toBe(1);
    expect(ctx.markdown).toContain("Dùng pnpm cho JS/TS");
    expect(ctx.markdown).toContain("writing-plans");
  });

  it("tracks skill links and boosts pinned/frequently-used tools in search", async () => {
    upsertSkillLink(db, {
      name: "remotion-video-creator",
      repoUrl: "https://github.com/example/remotion-skill",
      description: "Video automation",
      pinned: true,
    });
    recordSkillUsage(db, "remotion-video-creator");
    recordSkillUsage(db, "remotion-video-creator");

    const links = await listSkillLinks(db);
    expect(links.length).toBe(1);
    expect(links[0].useCount).toBe(2);
    expect(links[0].installed).toBeTrue(); // exists in .agents/skills/remotion-video-creator

    expect(togglePinSkillLink(db, "remotion-video-creator", false)?.pinned).toBeFalse();
    expect(deleteSkillLink(db, "remotion-video-creator")).toBeTrue();
    expect((await listSkillLinks(db)).length).toBe(0);

    // Tool usage & boost
    recordToolUsage(db, "alpha_browser_helper", "otter_core", "browser");
    recordToolUsage(db, "alpha_browser_helper", "otter_core", "browser");
    togglePinTool(db, "alpha_browser_helper", true, "otter_core", "browser");
    const prefs = listToolPrefs(db, { pinnedOnly: true });
    expect(prefs.length).toBe(1);

    const catalog: ToolCatalogEntry[] = [
      { name: "z_browser_tool", description: "browser helper action", group: "browser", server: "otter_core", enabled: true },
      { name: "alpha_browser_helper", description: "browser helper action", group: "browser", server: "otter_core", enabled: true },
    ];
    const boostMap = getToolPrefBoostMap(db);
    const results = searchToolsInCatalog(catalog, "browser helper", { boostMap });
    expect(results[0].name).toBe("alpha_browser_helper");
    expect(results[0].pinned).toBeTrue();
  });

  it("guards against mixing data when switching Firebase accounts", async () => {
    const cloudStore: Record<string, any> = {};
    setCloudFetchForTests(async (pathname, opts) => {
      const uid = decodeFirebaseUidFromJwt(opts?.idToken || null) || "unknown";
      if (pathname === "/api/account/sync/bundle" && (!opts?.method || opts.method === "GET")) {
        return { ok: true, uid, blobs: cloudStore[uid] || {} };
      }
      if (pathname === "/api/account/sync/bundle" && opts?.method === "POST") {
        cloudStore[uid] = cloudStore[uid] || {};
        for (const b of opts.body.blobs || []) {
          cloudStore[uid][b.kind] = { payload: b.payload, encrypted: false, updated_at: new Date().toISOString() };
        }
        return { ok: true, firestoreMirrored: true };
      }
      return { ok: true };
    });

    // Account A logs in and syncs
    saveMemory(db, { id: "mem-a", title: "Memory A", content: "Belongs to A" });
    const resA = await syncAllWithCloud({ db, idToken: makeFakeJwt("uid-A") });
    expect(resA.ok).toBeTrue();
    expect(cloudStore["uid-A"]["sync.ai_memories"]).toBeDefined();

    // Account B has remote memory on cloud
    cloudStore["uid-B"] = {
      "sync.ai_memories": {
        payload: JSON.stringify({
          version: 1,
          items: [
            {
              id: "mem-b",
              category: "fact",
              title: "Memory B",
              content: "Belongs to B",
              tags: [],
              pinned: true,
              source: "manual",
              createdAt: Date.now(),
              updatedAt: Date.now(),
              deletedAt: null,
            },
          ],
        }),
        encrypted: false,
        updated_at: new Date().toISOString(),
      },
    };

    // Account B logs in on same machine -> triggers switch guard
    setSyncMeta(db, "last_synced_uid", "uid-A");
    const switchGuard = await syncAllWithCloud({ db, idToken: makeFakeJwt("uid-B") });
    expect(switchGuard.ok).toBeFalse();
    expect(switchGuard.needsAccountSwitchDecision).toBeTrue();

    // Choose pull_replace -> removes A's local data, loads B's data
    const replaced = await syncAllWithCloud({ db, idToken: makeFakeJwt("uid-B"), strategy: "pull_replace" });
    expect(replaced.ok).toBeTrue();
    const memsAfter = listMemories(db).items;
    expect(memsAfter.length).toBe(1);
    expect(memsAfter[0].id).toBe("mem-b");
    expect(listBookmarks(db).total).toBe(0);
  });

  it("registers all new MCP tools and handles REST memory/skill/tool routes", async () => {
    const mcp = createMcpServer(undefined, { track: false });
    const registered = Object.keys((mcp as any)._registeredTools || {});
    for (const name of [
      "memory_save",
      "memory_search",
      "memory_list",
      "memory_delete",
      "memory_context",
      "skill_link_save",
      "skill_links_list",
    ]) {
      expect(registered).toContain(name);
    }

    // REST /api/memories
    const createRes = await handleMemoryRoutes(
      new Request("http://localhost:1993/api/memories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "API Mem", content: "REST works", pinned: true }),
      }),
      new URL("http://localhost:1993/api/memories"),
      db
    );
    expect(createRes?.status).toBe(200);
    const created: any = await createRes?.json();
    expect(created.memory.title).toBe("API Mem");

    // REST /api/skill-links
    const skRes = await handleMemoryRoutes(
      new Request("http://localhost:1993/api/skill-links", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "my-skill", repoUrl: "https://github.com/a/b", pinned: true }),
      }),
      new URL("http://localhost:1993/api/skill-links"),
      db
    );
    expect(skRes?.status).toBe(200);

    // REST /api/tool-prefs/:name/pin
    const tpRes = await handleMemoryRoutes(
      new Request("http://localhost:1993/api/tool-prefs/memory_save/pin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pinned: true }),
      }),
      new URL("http://localhost:1993/api/tool-prefs/memory_save/pin"),
      db
    );
    expect(tpRes?.status).toBe(200);
    const tpJson: any = await tpRes?.json();
    expect(tpJson.toolPref.pinned).toBeTrue();
  });
});
