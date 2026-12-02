import * as fs from "node:fs";
import { jsonResponse, errorResponse } from "./common";
import {
  browserProfileLauncher,
  checkProxyConnectivity,
  cloneProfile,
  createGroup,
  createProfile,
  deleteExtension,
  deleteGroup,
  deleteProfiles,
  detectInstalledBrowsers,
  getDisplays,
  getExtension,
  getExtensionsRootDir,
  importExtensionFromFolder,
  importExtensionFromZip,
  listExtensions,
  listGroups,
  listProfiles,
  listVirtualDevicePresets,
  listExistingEmulations,
  moveProfilesToGroup,
  parseProxyString,
  pickUniqueVirtualDevice,
  removeManagedExtensionFolder,
  toggleExtensionDefault,
  toPublicProxy,
  updateGroup,
  updateProfile,
  upsertExtension,
} from "../browser-manager";

const PREFIX = "/api/activity/v1/browser-manager";

async function readJson(req: Request): Promise<any> {
  try {
    return await req.json();
  } catch {
    return {};
  }
}

export async function handleBrowserManagerRoutes(
  req: Request,
  url: URL,
  onActivity?: (event: any) => void,
): Promise<Response | null> {
  if (!url.pathname.startsWith(PREFIX)) return null;
  const sub = url.pathname.slice(PREFIX.length);

  try {
    if (sub === "/browsers" && req.method === "GET") {
      return jsonResponse({ ok: true, browsers: detectInstalledBrowsers() }, 200, {}, req);
    }

    if (sub === "/displays" && req.method === "GET") {
      return jsonResponse({ ok: true, displays: getDisplays() }, 200, {}, req);
    }

    if (sub === "/devices" && req.method === "GET") {
      const osParam = url.searchParams.get("os") || undefined;
      const validOs =
        osParam === "windows" || osParam === "macos" || osParam === "linux" || osParam === "android"
          ? osParam
          : undefined;
      return jsonResponse({ ok: true, devices: listVirtualDevicePresets(validOs) }, 200, {}, req);
    }

    if (sub === "/devices/random" && req.method === "POST") {
      const body = await readJson(req);
      const osParam =
        body.os === "windows" || body.os === "macos" || body.os === "linux" || body.os === "android"
          ? body.os
          : undefined;
      const picked = pickUniqueVirtualDevice({
        os: osParam,
        existingEmulations: listExistingEmulations(),
      });
      return jsonResponse({ ok: true, ...picked }, 200, {}, req);
    }

    if (sub === "/proxy/parse" && req.method === "POST") {
      const body = await readJson(req);
      const parsed = parseProxyString(String(body.raw ?? body.proxy ?? ""));
      return jsonResponse({ ok: true, proxy: toPublicProxy(parsed) }, 200, {}, req);
    }

    if (sub === "/proxy/check" && req.method === "POST") {
      const body = await readJson(req);
      const proxy =
        typeof body.proxy === "string"
          ? parseProxyString(body.proxy)
          : body.proxy && typeof body.proxy === "object"
            ? {
                type: body.proxy.type || "http",
                host: String(body.proxy.host || "").trim(),
                port: Number(body.proxy.port || 0),
                username: String(body.proxy.username || ""),
                password: String(body.proxy.password || ""),
                allowInsecureTls: Boolean(body.proxy.allowInsecureTls),
              }
            : parseProxyString(String(body.raw || ""));
      const res = await checkProxyConnectivity(proxy);
      return jsonResponse(res, 200, {}, req);
    }

    if (sub === "/groups" && req.method === "GET") {
      return jsonResponse({ ok: true, groups: listGroups() }, 200, {}, req);
    }

    if (sub === "/groups" && req.method === "POST") {
      const body = await readJson(req);
      const group = createGroup(String(body.name ?? ""), body.color);
      return jsonResponse({ ok: true, group }, 200, {}, req);
    }

    const groupMatch = sub.match(/^\/groups\/([^/]+)$/);
    if (groupMatch) {
      const groupId = decodeURIComponent(groupMatch[1]!);
      if (req.method === "PATCH") {
        const body = await readJson(req);
        const group = updateGroup(groupId, { name: body.name, color: body.color });
        return jsonResponse({ ok: true, group }, 200, {}, req);
      }
      if (req.method === "DELETE") {
        return jsonResponse({ ok: deleteGroup(groupId) }, 200, {}, req);
      }
    }

    if (sub === "/profiles" && req.method === "GET") {
      const groupId = url.searchParams.get("groupId") || undefined;
      return jsonResponse({ ok: true, profiles: listProfiles(groupId) }, 200, {}, req);
    }

    if (sub === "/profiles" && req.method === "POST") {
      const body = await readJson(req);
      const profile = createProfile(body);
      onActivity?.({ type: "browser_manager", action: "profile_create", profileId: profile.id, name: profile.name });
      return jsonResponse({ ok: true, profile }, 200, {}, req);
    }

    if (sub === "/profiles/delete-batch" && req.method === "POST") {
      const body = await readJson(req);
      const ids = Array.isArray(body.profileIds) ? body.profileIds.map(String) : [];
      for (const id of ids) {
        if (browserProfileLauncher.isRunning(id)) {
          await browserProfileLauncher.stopProfile(id);
        }
      }
      const deleted = deleteProfiles(ids, body.deleteDiskData !== false);
      return jsonResponse({ ok: true, deleted }, 200, {}, req);
    }

    if (sub === "/profiles/move-group" && req.method === "POST") {
      const body = await readJson(req);
      const ids = Array.isArray(body.profileIds) ? body.profileIds.map(String) : [];
      const moved = moveProfilesToGroup(ids, body.groupId ?? null);
      return jsonResponse({ ok: true, moved }, 200, {}, req);
    }

    const cloneMatch = sub.match(/^\/profiles\/([^/]+)\/clone$/);
    if (cloneMatch && req.method === "POST") {
      const profileId = decodeURIComponent(cloneMatch[1]!);
      const profile = cloneProfile(profileId);
      return jsonResponse({ ok: true, profile }, 200, {}, req);
    }

    const profMatch = sub.match(/^\/profiles\/([^/]+)$/);
    if (profMatch) {
      const profileId = decodeURIComponent(profMatch[1]!);
      if (req.method === "PATCH") {
        const body = await readJson(req);
        const profile = updateProfile(profileId, body);
        return jsonResponse({ ok: true, profile }, 200, {}, req);
      }
      if (req.method === "DELETE") {
        if (browserProfileLauncher.isRunning(profileId)) {
          await browserProfileLauncher.stopProfile(profileId);
        }
        const deleted = deleteProfiles([profileId], true);
        return jsonResponse({ ok: deleted > 0, deleted }, 200, {}, req);
      }
    }

    if (sub === "/running" && req.method === "GET") {
      return jsonResponse({ ok: true, running: browserProfileLauncher.getRunningList() }, 200, {}, req);
    }

    if (sub === "/start" && req.method === "POST") {
      const body = await readJson(req);
      if (Array.isArray(body.profileIds) && body.profileIds.length > 0) {
        const res = await browserProfileLauncher.startProfilesBatch(body.profileIds.map(String), {
          autoArrange: body.autoArrange,
          displayId: body.displayId !== undefined ? Number(body.displayId) : undefined,
          mode: body.mode,
        });
        onActivity?.({ type: "browser_manager", action: "start_batch", count: res.started.length });
        return jsonResponse({ ok: true, ...res }, 200, {}, req);
      }
      if (!body.profileId) {
        return errorResponse("Thiếu profileId hoặc profileIds", 400, req);
      }
      const instance = await browserProfileLauncher.startProfile(String(body.profileId), {
        setAsActiveTarget: Boolean(body.setAsActiveTarget),
        startupUrlOverride: body.startupUrl,
      });
      onActivity?.({ type: "browser_manager", action: "start", profileId: instance.profileId, debugPort: instance.debugPort });
      return jsonResponse({ ok: true, instance }, 200, {}, req);
    }

    if (sub === "/stop" && req.method === "POST") {
      const body = await readJson(req);
      if (body.all) {
        const stopped = await browserProfileLauncher.stopAllProfiles();
        return jsonResponse({ ok: true, stopped }, 200, {}, req);
      }
      if (Array.isArray(body.profileIds) && body.profileIds.length > 0) {
        const stopped = await browserProfileLauncher.stopProfilesBatch(body.profileIds.map(String));
        return jsonResponse({ ok: true, stopped }, 200, {}, req);
      }
      if (!body.profileId) {
        return errorResponse("Thiếu profileId, profileIds hoặc all", 400, req);
      }
      const stopped = await browserProfileLauncher.stopProfile(String(body.profileId));
      return jsonResponse({ ok: stopped }, 200, {}, req);
    }

    if (sub === "/focus" && req.method === "POST") {
      const body = await readJson(req);
      if (!body.profileId) return errorResponse("Thiếu profileId", 400, req);
      const instance = await browserProfileLauncher.focusProfile(
        String(body.profileId),
        Boolean(body.setAsActiveTarget),
      );
      return jsonResponse({ ok: true, instance }, 200, {}, req);
    }

    if (sub === "/set-active-cdp" && req.method === "POST") {
      const body = await readJson(req);
      if (!body.profileId) return errorResponse("Thiếu profileId", 400, req);
      const instance = browserProfileLauncher.setActiveCdpTarget(String(body.profileId));
      return jsonResponse({ ok: true, instance }, 200, {}, req);
    }

    if (sub === "/arrange" && req.method === "POST") {
      const body = await readJson(req);
      const res = await browserProfileLauncher.arrangeWindows({
        mode: body.mode === "grid" || body.mode === "cascade" ? body.mode : "auto",
        cols: body.cols !== undefined ? Number(body.cols) : undefined,
        rows: body.rows !== undefined ? Number(body.rows) : undefined,
        gap: body.gap !== undefined ? Number(body.gap) : undefined,
        padding: body.padding !== undefined ? Number(body.padding) : undefined,
        displayId: body.displayId !== undefined ? Number(body.displayId) : undefined,
        profileIds: Array.isArray(body.profileIds) ? body.profileIds.map(String) : undefined,
      });
      return jsonResponse({ ok: true, ...res }, 200, {}, req);
    }

    if (sub === "/extensions" && req.method === "GET") {
      return jsonResponse({ ok: true, extensions: listExtensions() }, 200, {}, req);
    }

    if (sub === "/extensions/import" && req.method === "POST") {
      const body = await readJson(req);
      const rawPath = String(body.path ?? "").trim();
      if (!rawPath) return errorResponse("Thiếu đường dẫn thư mục hoặc file ZIP extension", 400, req);
      const rootDir = getExtensionsRootDir();
      const isZip =
        body.kind === "zip" ||
        (fs.existsSync(rawPath) && fs.statSync(rawPath).isFile() && rawPath.toLowerCase().endsWith(".zip"));
      const meta = isZip
        ? importExtensionFromZip(rawPath, rootDir)
        : importExtensionFromFolder(rawPath, rootDir);
      const extension = upsertExtension({ ...meta, enabledByDefault: Boolean(body.enabledByDefault) });
      return jsonResponse({ ok: true, extension }, 200, {}, req);
    }

    const extMatch = sub.match(/^\/extensions\/([^/]+)$/);
    if (extMatch) {
      const extId = decodeURIComponent(extMatch[1]!);
      if (req.method === "PATCH") {
        const body = await readJson(req);
        const extension = toggleExtensionDefault(extId, Boolean(body.enabledByDefault));
        if (!extension) return errorResponse("Không tìm thấy extension", 404, req);
        return jsonResponse({ ok: true, extension }, 200, {}, req);
      }
      if (req.method === "DELETE") {
        const existing = getExtension(extId);
        if (existing) {
          removeManagedExtensionFolder(existing.path, getExtensionsRootDir());
        }
        return jsonResponse({ ok: deleteExtension(extId) }, 200, {}, req);
      }
    }

    return null;
  } catch (err: any) {
    return errorResponse(err?.message || String(err), 400, req);
  }
}
