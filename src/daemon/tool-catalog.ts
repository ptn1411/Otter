/**
 * Progressive Tool Discovery — catalog + keyword search + schema on demand.
 * Nguồn: _registeredTools của phiên MCP (otter_core + MCP ngoài).
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { getLiveToolCatalogSource } from "./tool-groups";
import { getExternalServersState } from "./mcp-gateway";
import { getDatabase } from "./db";
import { getToolPrefBoostMap } from "./tool-prefs";

export interface ToolCatalogEntry {
  name: string;
  description: string;
  group: string | null;
  server: string;
  enabled: boolean;
  /** Chỉ có khi get_tool_schema hoặc includeSchema=true */
  inputSchema?: Record<string, unknown>;
}

export interface ToolSearchHit {
  name: string;
  description: string;
  group: string | null;
  server: string;
  enabled: boolean;
  score: number;
  pinned?: boolean;
  useCount?: number;
}

function truncateDesc(text: string, max = 160): string {
  const oneLine = text.replace(/\s+/g, " ").trim();
  if (oneLine.length <= max) return oneLine;
  return oneLine.slice(0, max - 1) + "…";
}

function inferServer(name: string, group: string | null): string {
  if (group === "external") {
    // qualifiedName dạng serverKey__tool hoặc serverKey_tool
    const dbl = name.indexOf("__");
    if (dbl > 0) return name.slice(0, dbl);
    return "external";
  }
  return "otter_core";
}

async function zodToJsonSchemaSafe(inputSchema: unknown): Promise<Record<string, unknown>> {
  if (!inputSchema) return { type: "object", properties: {} };
  // Đã là JSON Schema thuần (không phải Zod)
  if (
    typeof inputSchema === "object" &&
    inputSchema !== null &&
    "type" in (inputSchema as any) &&
    !(inputSchema as any)._def
  ) {
    return inputSchema as Record<string, unknown>;
  }
  // Zod object rỗng / shape không hợp lệ → schema không tham số
  const def = (inputSchema as any)?._def;
  if (!def || def.typeName === undefined) {
    return { type: "object", properties: {} };
  }
  try {
    const { zodToJsonSchema } = await import("zod-to-json-schema");
    const json = zodToJsonSchema(inputSchema as any, {
      $refStrategy: "none",
      strictUnions: true,
    }) as Record<string, unknown>;
    if (json && typeof json === "object") {
      const { $schema: _s, ...rest } = json as any;
      return rest;
    }
    return json;
  } catch {
    return { type: "object", properties: {} };
  }
}

/** Đọc catalog từ một McpServer instance. */
export async function buildCatalogFromMcp(
  mcp: McpServer,
  groupByToolName: Map<string, string> = new Map(),
  opts?: { includeDisabled?: boolean; includeSchema?: boolean }
): Promise<ToolCatalogEntry[]> {
  const includeDisabled = opts?.includeDisabled !== false;
  const includeSchema = opts?.includeSchema === true;
  const registered = (mcp as any)._registeredTools;
  if (!registered || typeof registered !== "object") return [];

  const out: ToolCatalogEntry[] = [];
  for (const [name, tool] of Object.entries<any>(registered)) {
    if (!tool) continue;
    const enabled = tool.enabled !== false;
    if (!enabled && !includeDisabled) continue;
    const group =
      groupByToolName.get(name) ??
      ((mcp as any).__otterGroupByToolName?.get?.(name) as string | undefined) ??
      null;
    const entry: ToolCatalogEntry = {
      name,
      description: typeof tool.description === "string" ? tool.description : "",
      group,
      server: inferServer(name, group),
      enabled,
    };
    if (includeSchema) {
      const external = findExternalToolSchema(name);
      entry.inputSchema = external ?? (await zodToJsonSchemaSafe(tool.inputSchema));
    }
    out.push(entry);
  }
  return out;
}

function findExternalToolSchema(qualifiedOrOriginal: string): Record<string, unknown> | null {
  for (const server of getExternalServersState()) {
    for (const t of server.tools) {
      if (t.qualifiedName === qualifiedOrOriginal || t.originalName === qualifiedOrOriginal) {
        return (t.inputSchema && typeof t.inputSchema === "object")
          ? (t.inputSchema as Record<string, unknown>)
          : { type: "object", properties: {} };
      }
    }
  }
  return null;
}

/** Lấy catalog từ phiên đang sống, hoặc tạo phiên tạm nếu chưa có. */
export async function resolveToolCatalog(opts?: {
  includeDisabled?: boolean;
  includeSchema?: boolean;
}): Promise<ToolCatalogEntry[]> {
  const live = getLiveToolCatalogSource();
  if (live) {
    return await buildCatalogFromMcp(live.mcp, live.groupByToolName, opts);
  }
  const { createMcpServer } = await import("./mcp");
  // track: false — chỉ dựng catalog tạm, không gắn vào liveInstances
  const mcp = createMcpServer(undefined, { track: false });
  const groupMap: Map<string, string> = (mcp as any).__otterGroupByToolName ?? new Map();
  return await buildCatalogFromMcp(mcp, groupMap, opts);
}

function tokenize(query: string): string[] {
  return query
    .toLowerCase()
    .split(/[^a-z0-9_\u00c0-\u024f\u1e00-\u1eff]+/i)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
}

/** Điểm keyword đơn giản: tên nặng hơn description; khớp exact/prefix được thưởng. */
export function scoreTool(
  entry: ToolCatalogEntry,
  query: string,
  tokens: string[],
  boostMap?: Map<string, { pinned: boolean; useCount: number }>
): number {
  const name = entry.name.toLowerCase();
  const desc = entry.description.toLowerCase();
  const group = (entry.group || "").toLowerCase();
  const server = entry.server.toLowerCase();
  const q = query.toLowerCase().trim();
  if (!q) return 0;

  let score = 0;
  if (name === q) score += 100;
  else if (name.includes(q)) score += 40;
  if (desc.includes(q)) score += 15;
  if (group === q) score += 20;
  if (server === q || server.includes(q)) score += 10;

  for (const tok of tokens) {
    if (name === tok) score += 50;
    else if (name.startsWith(tok) || name.includes(`_${tok}`) || name.includes(tok)) score += 25;
    if (desc.includes(tok)) score += 8;
    if (group.includes(tok)) score += 6;
    if (server.includes(tok)) score += 4;
  }

  if (score > 0 && boostMap) {
    const pref = boostMap.get(entry.name);
    if (pref) {
      if (pref.pinned) score += 25;
      if (pref.useCount > 0) score += Math.min(18, Math.log2(pref.useCount + 1) * 4);
    }
  }

  if (!entry.enabled) score *= 0.5;
  return score;
}

export function searchToolsInCatalog(
  catalog: ToolCatalogEntry[],
  query: string,
  opts?: {
    limit?: number;
    group?: string;
    server?: string;
    boostMap?: Map<string, { pinned: boolean; useCount: number }>;
  }
): ToolSearchHit[] {
  const limit = Math.min(Math.max(opts?.limit ?? 5, 1), 50);
  const tokens = tokenize(query);
  let pool = catalog;
  if (opts?.group) {
    const g = opts.group.toLowerCase();
    pool = pool.filter((t) => (t.group || "").toLowerCase() === g);
  }
  if (opts?.server) {
    const s = opts.server.toLowerCase();
    pool = pool.filter((t) => t.server.toLowerCase() === s);
  }

  const hits: ToolSearchHit[] = [];
  for (const entry of pool) {
    const score = scoreTool(entry, query, tokens, opts?.boostMap);
    if (score <= 0) continue;
    const pref = opts?.boostMap?.get(entry.name);
    hits.push({
      name: entry.name,
      description: truncateDesc(entry.description),
      group: entry.group,
      server: entry.server,
      enabled: entry.enabled,
      score: Math.round(score * 100) / 100,
      ...(pref?.pinned ? { pinned: true } : {}),
      ...(pref?.useCount ? { useCount: pref.useCount } : {}),
    });
  }
  hits.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  return hits.slice(0, limit);
}

export async function searchTools(
  query: string,
  opts?: {
    limit?: number;
    group?: string;
    server?: string;
    mcp?: McpServer;
    groupByToolName?: Map<string, string>;
    boostMap?: Map<string, { pinned: boolean; useCount: number }>;
  }
): Promise<{ query: string; totalIndexed: number; results: ToolSearchHit[] }> {
  const catalog = opts?.mcp
    ? await buildCatalogFromMcp(opts.mcp, opts.groupByToolName ?? new Map())
    : await resolveToolCatalog();
  let boostMap = opts?.boostMap;
  if (!boostMap) {
    try {
      boostMap = getToolPrefBoostMap(getDatabase());
    } catch {}
  }
  const results = searchToolsInCatalog(catalog, query, { ...opts, boostMap });
  return { query, totalIndexed: catalog.length, results };
}

export async function getToolSchema(
  toolName: string,
  opts?: { mcp?: McpServer; groupByToolName?: Map<string, string> }
): Promise<ToolCatalogEntry | null> {
  const name = toolName.trim();
  if (!name) return null;
  const catalog = opts?.mcp
    ? await buildCatalogFromMcp(opts.mcp, opts.groupByToolName ?? new Map(), {
        includeSchema: true,
        includeDisabled: true,
      })
    : await resolveToolCatalog({ includeSchema: true, includeDisabled: true });
  const exact = catalog.find((t) => t.name === name);
  if (exact) return exact;
  const ci = catalog.find((t) => t.name.toLowerCase() === name.toLowerCase());
  return ci ?? null;
}
