import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { getDatabase } from "../db";
import {
  AI_MEMORY_CATEGORIES,
  buildMemoryContextSummary,
  deleteMemory,
  listMemories,
  saveMemory,
  searchMemories,
} from "../ai-memory";

export function registerMemoryTools(mcp: McpServer, onActivity?: (event: any) => void): void {
  mcp.tool(
    "memory_save",
    "Lưu hoặc cập nhật một mục trí nhớ cá nhân của người dùng (sở thích, quy tắc làm việc, thông tin dự án, ghi chú quan trọng) để đồng bộ giữa các máy qua Account Cloud.",
    {
      id: z.string().optional().describe("ID mục trí nhớ nếu muốn cập nhật mục đã có"),
      title: z.string().describe("Tiêu đề ngắn gọn của trí nhớ"),
      content: z.string().describe("Nội dung chi tiết cần AI ghi nhớ"),
      category: z
        .enum(["preference", "fact", "rule", "project", "note"])
        .optional()
        .describe("Phân loại: preference | fact | rule | project | note (mặc định: note)"),
      tags: z.array(z.string()).optional().describe("Danh sách thẻ tag liên quan"),
      pinned: z.boolean().optional().describe("Ghim lên đầu ngữ cảnh để AI luôn ưu tiên nhớ"),
    },
    async (args) => {
      try {
        const db = getDatabase();
        const mem = saveMemory(db, {
          id: args.id,
          title: args.title,
          content: args.content,
          category: args.category,
          tags: args.tags,
          pinned: args.pinned,
          source: "ai",
        });
        onActivity?.({ type: "memory_action", action: "save", id: mem.id, title: mem.title });
        return {
          content: [
            {
              type: "text",
              text: `✅ Đã lưu trí nhớ AI [${mem.category}] "${mem.title}" (ID: ${mem.id})${mem.pinned ? " [📌 Đã ghim]" : ""}`,
            },
          ],
        };
      } catch (err: any) {
        return {
          content: [{ type: "text", text: `Lỗi lưu trí nhớ AI: ${err.message}` }],
          isError: true,
        };
      }
    }
  );

  mcp.tool(
    "memory_search",
    "Tìm kiếm trí nhớ cá nhân của người dùng theo từ khóa hoặc phân loại.",
    {
      query: z.string().describe("Từ khóa tìm kiếm (tên dự án, thói quen, quy tắc...)"),
      category: z.enum(["preference", "fact", "rule", "project", "note", "all"]).optional(),
      limit: z.number().optional().describe("Số kết quả tối đa (mặc định 15)"),
    },
    async ({ query, category, limit }) => {
      try {
        const db = getDatabase();
        const items = searchMemories(db, query, { category, limit: limit || 15 });
        onActivity?.({ type: "memory_action", action: "search", query, count: items.length });
        if (items.length === 0) {
          return {
            content: [{ type: "text", text: `Không tìm thấy trí nhớ nào khớp với "${query}".` }],
          };
        }
        const text = items
          .map(
            (m) =>
              `• ${m.pinned ? "📌 " : ""}[${m.category}] **${m.title}** (ID: ${m.id})\n  ${m.content}${m.tags.length ? `\n  Tags: ${m.tags.join(", ")}` : ""}`
          )
          .join("\n\n");
        return { content: [{ type: "text", text }] };
      } catch (err: any) {
        return {
          content: [{ type: "text", text: `Lỗi tìm kiếm trí nhớ: ${err.message}` }],
          isError: true,
        };
      }
    }
  );

  mcp.tool(
    "memory_list",
    "Liệt kê danh sách trí nhớ cá nhân của người dùng đã đồng bộ.",
    {
      category: z
        .enum(["preference", "fact", "rule", "project", "note", "all"])
        .optional()
        .describe(`Lọc theo loại (${AI_MEMORY_CATEGORIES.join(", ")}, all)`),
      pinnedOnly: z.boolean().optional().describe("Chỉ lấy các mục đã ghim"),
      limit: z.number().optional().describe("Số mục tối đa (mặc định 30)"),
    },
    async ({ category, pinnedOnly, limit }) => {
      try {
        const db = getDatabase();
        const res = listMemories(db, { category, pinnedOnly, limit: limit || 30 });
        onActivity?.({ type: "memory_action", action: "list", count: res.items.length });
        if (res.items.length === 0) {
          return { content: [{ type: "text", text: "Kho trí nhớ AI hiện đang trống." }] };
        }
        const text = res.items
          .map(
            (m) =>
              `• ${m.pinned ? "📌 " : ""}[${m.category}] **${m.title}** (ID: ${m.id})\n  ${m.content}`
          )
          .join("\n\n");
        return {
          content: [{ type: "text", text: `🧠 Có ${res.total} mục trí nhớ:\n\n${text}` }],
        };
      } catch (err: any) {
        return {
          content: [{ type: "text", text: `Lỗi liệt kê trí nhớ: ${err.message}` }],
          isError: true,
        };
      }
    }
  );

  mcp.tool(
    "memory_delete",
    "Xóa một mục trí nhớ AI theo ID (xóa mềm để đồng bộ sang các máy khác).",
    {
      id: z.string().describe("Mã ID của mục trí nhớ cần xóa (ví dụ: 'mem-...')"),
    },
    async ({ id }) => {
      try {
        const db = getDatabase();
        const ok = deleteMemory(db, id);
        onActivity?.({ type: "memory_action", action: "delete", id, ok });
        return {
          content: [
            {
              type: "text",
              text: ok ? `🗑️ Đã xóa trí nhớ ID: ${id}` : `Không tìm thấy trí nhớ ID: ${id}`,
            },
          ],
        };
      } catch (err: any) {
        return {
          content: [{ type: "text", text: `Lỗi xóa trí nhớ: ${err.message}` }],
          isError: true,
        };
      }
    }
  );

  mcp.tool(
    "memory_context",
    "Nạp nhanh toàn bộ ngữ cảnh cá nhân đã đồng bộ của người dùng: trí nhớ AI ghim/gần đây, link skill hay dùng, tool ưu tiên, lệnh slash ghim và bookmarks.",
    {},
    async () => {
      try {
        const db = getDatabase();
        const summary = buildMemoryContextSummary(db);
        onActivity?.({
          type: "memory_action",
          action: "context",
          memories: summary.memories.length,
          skills: summary.skillLinks.length,
          tools: summary.toolPrefs.length,
        });
        return {
          content: [{ type: "text", text: summary.markdown }],
        };
      } catch (err: any) {
        return {
          content: [{ type: "text", text: `Lỗi nạp ngữ cảnh trí nhớ: ${err.message}` }],
          isError: true,
        };
      }
    }
  );
}
