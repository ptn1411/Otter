/**
 * REST routes cho Trí nhớ AI (/api/memories), Skill Links (/api/skill-links), và Tool Prefs (/api/tool-prefs).
 */
import type { Database } from "bun:sqlite";
import { jsonResponse, errorResponse } from "./common";
import {
  buildMemoryContextSummary,
  deleteMemory,
  listMemories,
  saveMemory,
  searchMemories,
  togglePinMemory,
} from "../ai-memory";
import {
  deleteSkillLink,
  installSkillFromRepoUrl,
  listSkillLinks,
  sanitizeSkillName,
  togglePinSkillLink,
  upsertSkillLink,
} from "../skill-links";
import { listToolPrefs, togglePinTool } from "../tool-prefs";

export async function handleMemoryRoutes(req: Request, url: URL, db: Database): Promise<Response | null> {
  // 1. AI Memories
  if (url.pathname === "/api/memories/context" && req.method === "GET") {
    try {
      const ctx = buildMemoryContextSummary(db);
      return jsonResponse({ ok: true, ...ctx });
    } catch (err: any) {
      return errorResponse(err.message, 500);
    }
  }

  if (url.pathname === "/api/memories" && req.method === "GET") {
    const q = url.searchParams.get("q") || url.searchParams.get("query");
    const category = url.searchParams.get("category") || undefined;
    const pinnedOnly = url.searchParams.get("pinned") === "true";
    const limit = Number(url.searchParams.get("limit") || 50);
    if (q) {
      const items = searchMemories(db, q, { category, limit });
      return jsonResponse({ items, total: items.length });
    }
    return jsonResponse(listMemories(db, { category, pinnedOnly, limit }));
  }

  if (url.pathname === "/api/memories" && req.method === "POST") {
    try {
      const body: any = await req.json();
      const memory = saveMemory(db, body);
      return jsonResponse({ ok: true, memory });
    } catch (err: any) {
      return errorResponse(err.message, 400);
    }
  }

  const memPinMatch = url.pathname.match(/^\/api\/memories\/([^/]+)\/pin$/);
  if (memPinMatch && req.method === "POST") {
    const id = decodeURIComponent(memPinMatch[1]);
    let pinned: boolean | undefined;
    try {
      const body: any = await req.json();
      if (typeof body.pinned === "boolean") pinned = body.pinned;
    } catch {}
    const memory = togglePinMemory(db, id, pinned);
    if (!memory) return errorResponse("Không tìm thấy trí nhớ", 404);
    return jsonResponse({ ok: true, memory });
  }

  const memIdMatch = url.pathname.match(/^\/api\/memories\/([^/]+)$/);
  if (memIdMatch && req.method === "PATCH") {
    try {
      const id = decodeURIComponent(memIdMatch[1]);
      const body: any = await req.json();
      const memory = saveMemory(db, { ...body, id });
      return jsonResponse({ ok: true, memory });
    } catch (err: any) {
      return errorResponse(err.message, 400);
    }
  }

  if (memIdMatch && req.method === "DELETE") {
    const id = decodeURIComponent(memIdMatch[1]);
    const ok = deleteMemory(db, id);
    return jsonResponse({ ok });
  }

  // 2. Skill Links
  if (url.pathname === "/api/skill-links" && req.method === "GET") {
    try {
      const pinnedOnly = url.searchParams.get("pinned") === "true";
      const missingOnly = url.searchParams.get("missing") === "true";
      const items = await listSkillLinks(db, { pinnedOnly, missingOnly });
      return jsonResponse({ items, total: items.length });
    } catch (err: any) {
      return errorResponse(err.message, 500);
    }
  }

  if (url.pathname === "/api/skill-links" && req.method === "POST") {
    try {
      const body: any = await req.json();
      const link = upsertSkillLink(db, {
        id: body.id,
        name: body.name,
        repoUrl: body.repoUrl || body.repo_url || "",
        description: body.description,
        tags: body.tags,
        pinned: body.pinned,
      });
      return jsonResponse({ ok: true, skillLink: link });
    } catch (err: any) {
      return errorResponse(err.message, 400);
    }
  }

  const skillPinMatch = url.pathname.match(/^\/api\/skill-links\/([^/]+)\/pin$/);
  if (skillPinMatch && req.method === "POST") {
    const idOrName = decodeURIComponent(skillPinMatch[1]);
    let pinned: boolean | undefined;
    try {
      const body: any = await req.json();
      if (typeof body.pinned === "boolean") pinned = body.pinned;
    } catch {}
    const link = togglePinSkillLink(db, idOrName, pinned);
    if (!link) return errorResponse("Không tìm thấy skill link", 404);
    return jsonResponse({ ok: true, skillLink: link });
  }

  const skillInstallMatch = url.pathname.match(/^\/api\/skill-links\/([^/]+)\/install$/);
  if (skillInstallMatch && req.method === "POST") {
    try {
      const idOrName = decodeURIComponent(skillInstallMatch[1]);
      const norm = sanitizeSkillName(idOrName);
      const body: any = await req.json().catch(() => ({}));
      const links = await listSkillLinks(db);
      const found = links.find((l) => l.id === idOrName || l.name === norm || l.name === idOrName);
      const repoUrl = body.repoUrl || body.repo_url || found?.repoUrl;
      if (!repoUrl) return errorResponse("Skill link chưa có repo_url để cài đặt", 400);
      const installed = await installSkillFromRepoUrl(repoUrl, found?.name || norm || idOrName);
      const updated = upsertSkillLink(db, {
        name: installed.name,
        repoUrl: installed.repoUrl,
        description: installed.description,
      });
      return jsonResponse({ ok: true, installed, skillLink: updated });
    } catch (err: any) {
      return errorResponse(err.message, 400);
    }
  }

  const skillDelMatch = url.pathname.match(/^\/api\/skill-links\/([^/]+)$/);
  if (skillDelMatch && req.method === "DELETE") {
    const idOrName = decodeURIComponent(skillDelMatch[1]);
    const ok = deleteSkillLink(db, idOrName);
    return jsonResponse({ ok });
  }

  // 3. Tool Preferences (pinned & usage stats)
  if (url.pathname === "/api/tool-prefs" && req.method === "GET") {
    const pinnedOnly = url.searchParams.get("pinned") === "true";
    const limit = Number(url.searchParams.get("limit") || 100);
    const items = listToolPrefs(db, { pinnedOnly, limit });
    return jsonResponse({ items, total: items.length });
  }

  const toolPinMatch = url.pathname.match(/^\/api\/tool-prefs\/([^/]+)\/pin$/);
  if (toolPinMatch && req.method === "POST") {
    try {
      const toolName = decodeURIComponent(toolPinMatch[1]);
      const body: any = await req.json().catch(() => ({}));
      const pref = togglePinTool(
        db,
        toolName,
        typeof body.pinned === "boolean" ? body.pinned : undefined,
        body.server || "otter_core",
        body.groupId || null
      );
      return jsonResponse({ ok: true, toolPref: pref });
    } catch (err: any) {
      return errorResponse(err.message, 400);
    }
  }

  return null;
}
