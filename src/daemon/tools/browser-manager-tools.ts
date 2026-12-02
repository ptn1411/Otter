import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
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
  getPublicProfile,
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
  updateGroup,
  updateProfile,
  upsertExtension,
} from "../browser-manager";

export interface BrowserManagerToolMeta {
  name: string;
  title: string;
  description: string;
}

export const BROWSER_MANAGER_TOOL_DEFS: BrowserManagerToolMeta[] = [
  {
    name: "browser_mgr_detect_browsers",
    title: "Dò trình duyệt đã cài trên máy",
    description:
      "Tự động phát hiện các trình duyệt Chromium trên máy (Chrome, Chrome for Testing, Chromium, Edge, Brave), phiên bản và khả năng nạp extension.",
  },
  {
    name: "browser_mgr_proxy_check",
    title: "Phân tích & kiểm tra kết nối Proxy",
    description:
      "Kiểm tra proxy HTTP/HTTPS/SOCKS5 (có hoặc không có user:pass), đo độ trễ, IP đầu ra, quốc gia và múi giờ.",
  },
  {
    name: "browser_mgr_groups",
    title: "Quản lý nhóm Browser Profiles",
    description: "Liệt kê, tạo, sửa hoặc xóa nhóm phân loại browser profiles (action: list | create | update | delete).",
  },
  {
    name: "browser_mgr_profiles",
    title: "Quản lý Browser Profiles đa luồng",
    description:
      "CRUD browser profiles cô lập lưu trong SQLite (action: list | get | create | update | clone | delete | move_group).",
  },
  {
    name: "browser_mgr_start",
    title: "Khởi chạy Browser Profile (CDP cổng riêng)",
    description:
      "Mở 1 hoặc nhiều browser profile với user-data-dir cô lập, LocalProxyBridge tự động, CDP emulation sạch và tùy chọn tự sắp xếp cửa sổ hoặc đặt làm CDP đích AI.",
  },
  {
    name: "browser_mgr_stop",
    title: "Đóng Browser Profile đang chạy",
    description: "Đóng 1 profile, danh sách profileIds hoặc tất cả các browser profile đang mở.",
  },
  {
    name: "browser_mgr_running",
    title: "Danh sách Browser Profiles đang chạy",
    description: "Xem các browser profile đang chạy kèm PID, cổng CDP, WebSocket endpoint và cổng LocalProxyBridge.",
  },
  {
    name: "browser_mgr_focus",
    title: "Focus & chọn CDP đích cho AI",
    description: "Đưa cửa sổ browser profile đang chạy lên trước và tùy chọn đặt làm cổng CDP mặc định cho browser_* tools.",
  },
  {
    name: "browser_mgr_arrange",
    title: "Sắp xếp cửa sổ các Browser Profiles",
    description: "Sắp xếp tự động các cửa sổ trình duyệt đang chạy theo lưới (auto/grid) hoặc bậc thang (cascade) trên màn hình chỉ định.",
  },
  {
    name: "browser_mgr_extensions",
    title: "Quản lý Chrome Extensions theo Profile",
    description:
      "Liệt kê, nạp từ thư mục hoặc file ZIP (an toàn chống Zip Slip), bật/tắt mặc định hoặc xóa extension (action: list | import_folder | import_zip | toggle_default | delete).",
  },
  {
    name: "browser_mgr_devices",
    title: "Danh sách Thiết bị ảo & Random chống trùng",
    description:
      "Liệt kê 24 thiết bị ảo (Windows, macOS, Linux, Android) đồng bộ GPU/CPU/RAM/Screen/Platform hoặc random thiết bị ảo chưa trùng với các profile hiện có (action: list | random).",
  },
];

function okText(value: unknown): { content: [{ type: "text"; text: string }] } {
  return { content: [{ type: "text", text: JSON.stringify(value, null, 2) }] };
}

function errText(message: string): { content: [{ type: "text"; text: string }]; isError: boolean } {
  return { content: [{ type: "text", text: message }], isError: true };
}

export async function executeBrowserManagerTool(
  toolName: string,
  args: Record<string, any> = {},
  onActivity?: (event: any) => void,
): Promise<any> {
  if (toolName === "browser_mgr_detect_browsers") {
    return {
      ok: true,
      browsers: detectInstalledBrowsers(),
      displays: getDisplays(),
    };
  }

  if (toolName === "browser_mgr_proxy_check") {
    const proxy =
      typeof args.proxy === "string"
        ? parseProxyString(args.proxy)
        : args.proxy && typeof args.proxy === "object"
          ? {
              type: args.proxy.type || "http",
              host: String(args.proxy.host || "").trim(),
              port: Number(args.proxy.port || 0),
              username: String(args.proxy.username || ""),
              password: String(args.proxy.password || ""),
              allowInsecureTls: Boolean(args.proxy.allowInsecureTls),
            }
          : parseProxyString(String(args.raw || ""));
    const result = await checkProxyConnectivity(proxy);
    return { ok: result.ok, proxySummary: `${proxy.type}://${proxy.host}:${proxy.port}`, ...result };
  }

  if (toolName === "browser_mgr_groups") {
    const action = String(args.action || "list");
    if (action === "list") return { ok: true, groups: listGroups() };
    if (action === "create") {
      const group = createGroup(String(args.name || ""), args.color);
      return { ok: true, group };
    }
    if (action === "update") {
      if (!args.id) throw new Error("Thiếu 'id' nhóm");
      const group = updateGroup(String(args.id), { name: args.name, color: args.color });
      return { ok: true, group };
    }
    if (action === "delete") {
      if (!args.id) throw new Error("Thiếu 'id' nhóm");
      return { ok: deleteGroup(String(args.id)) };
    }
    throw new Error(`Action không hợp lệ: ${action}`);
  }

  if (toolName === "browser_mgr_profiles") {
    const action = String(args.action || "list");
    if (action === "list") {
      return { ok: true, profiles: listProfiles(args.groupId || undefined) };
    }
    if (action === "get") {
      if (!args.id) throw new Error("Thiếu 'id' profile");
      const profile = getPublicProfile(String(args.id));
      if (!profile) throw new Error(`Không tìm thấy profile ${args.id}`);
      return { ok: true, profile };
    }
    if (action === "create") {
      const profile = createProfile({
        name: String(args.name || ""),
        groupId: args.groupId,
        notes: args.notes,
        startupUrl: args.startupUrl,
        browserPath: args.browserPath,
        proxy: args.proxy,
        emulation: args.emulation,
        extensionIds: args.extensionIds,
        useDefaultExtensions: args.useDefaultExtensions,
      });
      onActivity?.({ type: "browser_manager", action: "profile_create", profileId: profile.id, name: profile.name });
      return { ok: true, profile };
    }
    if (action === "update") {
      if (!args.id) throw new Error("Thiếu 'id' profile");
      const profile = updateProfile(String(args.id), {
        name: args.name,
        groupId: args.groupId,
        notes: args.notes,
        startupUrl: args.startupUrl,
        browserPath: args.browserPath,
        proxy: args.proxy,
        emulation: args.emulation,
        extensionIds: args.extensionIds,
        useDefaultExtensions: args.useDefaultExtensions,
        keepExistingPassword: args.keepExistingPassword,
      });
      return { ok: true, profile };
    }
    if (action === "clone") {
      if (!args.id) throw new Error("Thiếu 'id' profile");
      const profile = cloneProfile(String(args.id));
      return { ok: true, profile };
    }
    if (action === "move_group") {
      const ids = Array.isArray(args.profileIds) ? args.profileIds.map(String) : args.id ? [String(args.id)] : [];
      const moved = moveProfilesToGroup(ids, args.groupId ?? null);
      return { ok: true, moved };
    }
    if (action === "delete") {
      const ids = Array.isArray(args.profileIds) ? args.profileIds.map(String) : args.id ? [String(args.id)] : [];
      for (const id of ids) {
        if (browserProfileLauncher.isRunning(id)) {
          await browserProfileLauncher.stopProfile(id);
        }
      }
      const deleted = deleteProfiles(ids, args.deleteDiskData !== false);
      return { ok: true, deleted };
    }
    throw new Error(`Action không hợp lệ: ${action}`);
  }

  if (toolName === "browser_mgr_start") {
    if (Array.isArray(args.profileIds) && args.profileIds.length > 0) {
      const res = await browserProfileLauncher.startProfilesBatch(args.profileIds.map(String), {
        autoArrange: args.autoArrange,
        displayId: args.displayId !== undefined ? Number(args.displayId) : undefined,
        mode: args.mode,
      });
      onActivity?.({ type: "browser_manager", action: "start_batch", count: res.started.length });
      return { ok: true, ...res };
    }
    if (!args.profileId) throw new Error("Thiếu 'profileId' hoặc 'profileIds'");
    const info = await browserProfileLauncher.startProfile(String(args.profileId), {
      setAsActiveTarget: Boolean(args.setAsActiveTarget),
      startupUrlOverride: args.startupUrl,
    });
    onActivity?.({
      type: "browser_manager",
      action: "start",
      profileId: info.profileId,
      debugPort: info.debugPort,
    });
    return { ok: true, instance: info };
  }

  if (toolName === "browser_mgr_stop") {
    if (args.all) {
      const stopped = await browserProfileLauncher.stopAllProfiles();
      return { ok: true, stopped };
    }
    if (Array.isArray(args.profileIds) && args.profileIds.length > 0) {
      const stopped = await browserProfileLauncher.stopProfilesBatch(args.profileIds.map(String));
      return { ok: true, stopped };
    }
    if (!args.profileId) throw new Error("Thiếu 'profileId', 'profileIds' hoặc 'all: true'");
    const stopped = await browserProfileLauncher.stopProfile(String(args.profileId));
    return { ok: stopped };
  }

  if (toolName === "browser_mgr_running") {
    return { ok: true, running: browserProfileLauncher.getRunningList() };
  }

  if (toolName === "browser_mgr_focus") {
    if (!args.profileId) throw new Error("Thiếu 'profileId'");
    const info = await browserProfileLauncher.focusProfile(
      String(args.profileId),
      Boolean(args.setAsActiveTarget),
    );
    return { ok: true, instance: info };
  }

  if (toolName === "browser_mgr_arrange") {
    const res = await browserProfileLauncher.arrangeWindows({
      mode: args.mode === "grid" || args.mode === "cascade" ? args.mode : "auto",
      cols: args.cols !== undefined ? Number(args.cols) : undefined,
      rows: args.rows !== undefined ? Number(args.rows) : undefined,
      gap: args.gap !== undefined ? Number(args.gap) : undefined,
      padding: args.padding !== undefined ? Number(args.padding) : undefined,
      displayId: args.displayId !== undefined ? Number(args.displayId) : undefined,
      profileIds: Array.isArray(args.profileIds) ? args.profileIds.map(String) : undefined,
    });
    return { ok: true, ...res };
  }

  if (toolName === "browser_mgr_extensions") {
    const action = String(args.action || "list");
    const rootDir = getExtensionsRootDir();
    if (action === "list") return { ok: true, extensions: listExtensions() };
    if (action === "import_folder") {
      if (!args.path) throw new Error("Thiếu 'path' thư mục extension");
      const meta = importExtensionFromFolder(String(args.path), rootDir);
      const ext = upsertExtension({ ...meta, enabledByDefault: Boolean(args.enabledByDefault) });
      return { ok: true, extension: ext };
    }
    if (action === "import_zip") {
      if (!args.path) throw new Error("Thiếu 'path' file ZIP extension");
      const meta = importExtensionFromZip(String(args.path), rootDir);
      const ext = upsertExtension({ ...meta, enabledByDefault: Boolean(args.enabledByDefault) });
      return { ok: true, extension: ext };
    }
    if (action === "toggle_default") {
      if (!args.id) throw new Error("Thiếu 'id' extension");
      const ext = toggleExtensionDefault(String(args.id), Boolean(args.enabledByDefault));
      return { ok: Boolean(ext), extension: ext };
    }
    if (action === "delete") {
      if (!args.id) throw new Error("Thiếu 'id' extension");
      const existing = getExtension(String(args.id));
      if (existing) {
        removeManagedExtensionFolder(existing.path, rootDir);
      }
      return { ok: deleteExtension(String(args.id)) };
    }
    throw new Error(`Action không hợp lệ: ${action}`);
  }

  if (toolName === "browser_mgr_devices") {
    const action = String(args.action || "list");
    const validOs =
      args.os === "windows" || args.os === "macos" || args.os === "linux" || args.os === "android"
        ? args.os
        : undefined;
    if (action === "list") {
      return { ok: true, devices: listVirtualDevicePresets(validOs) };
    }
    if (action === "random") {
      const picked = pickUniqueVirtualDevice({
        os: validOs,
        existingEmulations: listExistingEmulations(),
      });
      return { ok: true, ...picked };
    }
    throw new Error(`Action không hợp lệ: ${action}`);
  }

  throw new Error(`Không hỗ trợ tool ${toolName}`);
}

export function registerBrowserManagerTools(mcp: McpServer, onActivity?: (event: any) => void): void {
  mcp.tool(
    "browser_mgr_detect_browsers",
    BROWSER_MANAGER_TOOL_DEFS[0]!.description,
    {},
    async () => {
      try {
        return okText(await executeBrowserManagerTool("browser_mgr_detect_browsers", {}, onActivity));
      } catch (e: any) {
        return errText(e.message);
      }
    },
  );

  mcp.tool(
    "browser_mgr_proxy_check",
    BROWSER_MANAGER_TOOL_DEFS[1]!.description,
    {
      proxy: z
        .union([
          z.string(),
          z.object({
            type: z.enum(["none", "http", "https", "socks5"]),
            host: z.string(),
            port: z.number(),
            username: z.string().optional(),
            password: z.string().optional(),
            allowInsecureTls: z.boolean().optional(),
          }),
        ])
        .describe("Chuỗi proxy (vd socks5://user:pass@host:port hoặc host:port:user:pass) hoặc object cấu hình"),
    },
    async (args) => {
      try {
        return okText(await executeBrowserManagerTool("browser_mgr_proxy_check", args, onActivity));
      } catch (e: any) {
        return errText(e.message);
      }
    },
  );

  mcp.tool(
    "browser_mgr_groups",
    BROWSER_MANAGER_TOOL_DEFS[2]!.description,
    {
      action: z.enum(["list", "create", "update", "delete"]).default("list"),
      id: z.string().optional(),
      name: z.string().optional(),
      color: z.string().optional(),
    },
    async (args) => {
      try {
        return okText(await executeBrowserManagerTool("browser_mgr_groups", args, onActivity));
      } catch (e: any) {
        return errText(e.message);
      }
    },
  );

  mcp.tool(
    "browser_mgr_profiles",
    BROWSER_MANAGER_TOOL_DEFS[3]!.description,
    {
      action: z.enum(["list", "get", "create", "update", "clone", "delete", "move_group"]).default("list"),
      id: z.string().optional(),
      profileIds: z.array(z.string()).optional(),
      name: z.string().optional(),
      groupId: z.string().nullable().optional(),
      notes: z.string().optional(),
      startupUrl: z.string().optional(),
      browserPath: z.string().optional(),
      proxy: z.union([z.string(), z.record(z.any())]).optional(),
      emulation: z.record(z.any()).optional(),
      extensionIds: z.array(z.string()).optional(),
      useDefaultExtensions: z.boolean().optional(),
      deleteDiskData: z.boolean().optional(),
    },
    async (args) => {
      try {
        return okText(await executeBrowserManagerTool("browser_mgr_profiles", args, onActivity));
      } catch (e: any) {
        return errText(e.message);
      }
    },
  );

  mcp.tool(
    "browser_mgr_start",
    BROWSER_MANAGER_TOOL_DEFS[4]!.description,
    {
      profileId: z.string().optional(),
      profileIds: z.array(z.string()).optional(),
      autoArrange: z.boolean().optional(),
      displayId: z.number().optional(),
      mode: z.enum(["auto", "grid", "cascade"]).optional(),
      setAsActiveTarget: z.boolean().optional(),
      startupUrl: z.string().optional(),
    },
    async (args) => {
      try {
        return okText(await executeBrowserManagerTool("browser_mgr_start", args, onActivity));
      } catch (e: any) {
        return errText(e.message);
      }
    },
  );

  mcp.tool(
    "browser_mgr_stop",
    BROWSER_MANAGER_TOOL_DEFS[5]!.description,
    {
      profileId: z.string().optional(),
      profileIds: z.array(z.string()).optional(),
      all: z.boolean().optional(),
    },
    async (args) => {
      try {
        return okText(await executeBrowserManagerTool("browser_mgr_stop", args, onActivity));
      } catch (e: any) {
        return errText(e.message);
      }
    },
  );

  mcp.tool(
    "browser_mgr_running",
    BROWSER_MANAGER_TOOL_DEFS[6]!.description,
    {},
    async () => {
      try {
        return okText(await executeBrowserManagerTool("browser_mgr_running", {}, onActivity));
      } catch (e: any) {
        return errText(e.message);
      }
    },
  );

  mcp.tool(
    "browser_mgr_focus",
    BROWSER_MANAGER_TOOL_DEFS[7]!.description,
    {
      profileId: z.string(),
      setAsActiveTarget: z.boolean().optional(),
    },
    async (args) => {
      try {
        return okText(await executeBrowserManagerTool("browser_mgr_focus", args, onActivity));
      } catch (e: any) {
        return errText(e.message);
      }
    },
  );

  mcp.tool(
    "browser_mgr_arrange",
    BROWSER_MANAGER_TOOL_DEFS[8]!.description,
    {
      mode: z.enum(["auto", "grid", "cascade"]).default("auto"),
      cols: z.number().optional(),
      rows: z.number().optional(),
      gap: z.number().optional(),
      padding: z.number().optional(),
      displayId: z.number().optional(),
      profileIds: z.array(z.string()).optional(),
    },
    async (args) => {
      try {
        return okText(await executeBrowserManagerTool("browser_mgr_arrange", args, onActivity));
      } catch (e: any) {
        return errText(e.message);
      }
    },
  );

  mcp.tool(
    "browser_mgr_extensions",
    BROWSER_MANAGER_TOOL_DEFS[9]!.description,
    {
      action: z.enum(["list", "import_folder", "import_zip", "toggle_default", "delete"]).default("list"),
      id: z.string().optional(),
      path: z.string().optional(),
      enabledByDefault: z.boolean().optional(),
    },
    async (args) => {
      try {
        return okText(await executeBrowserManagerTool("browser_mgr_extensions", args, onActivity));
      } catch (e: any) {
        return errText(e.message);
      }
    },
  );

  mcp.tool(
    "browser_mgr_devices",
    BROWSER_MANAGER_TOOL_DEFS[10]!.description,
    {
      action: z.enum(["list", "random"]).default("list"),
      os: z.enum(["windows", "macos", "linux", "android"]).optional(),
    },
    async (args) => {
      try {
        return okText(await executeBrowserManagerTool("browser_mgr_devices", args, onActivity));
      } catch (e: any) {
        return errText(e.message);
      }
    },
  );
}
