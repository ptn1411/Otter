/**
 * Progressive Tool Discovery — search_tools + get_tool_schema.
 * Đăng ký NGOÀI tool-groups capture (luôn bật) giống tool_groups_*.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { searchTools, getToolSchema } from "../tool-catalog";

function groupMapOf(mcp: McpServer): Map<string, string> {
  return ((mcp as any).__otterGroupByToolName as Map<string, string> | undefined) ?? new Map();
}

export function registerMcpDiscoveryTools(mcp: McpServer, onActivity?: (event: any) => void): void {
  mcp.tool(
    "mcp_search_tools",
    "Tìm MCP tools (otter_core + MCP ngoài) theo từ khóa/ngôn ngữ tự nhiên. Chỉ trả name, mô tả ngắn, group/server và score — KHÔNG trả full schema. Sau khi chọn tool, gọi mcp_get_tool_schema rồi mới gọi tool đó. limit mặc định 5.",
    {
      query: z
        .string()
        .min(1)
        .describe("Từ khóa hoặc mô tả nhu cầu, ví dụ: 'github readme', 'đăng bài facebook', 'ssh vps'"),
      limit: z
        .number()
        .int()
        .min(1)
        .max(50)
        .optional()
        .describe("Số kết quả tối đa (mặc định 5)"),
      group: z
        .string()
        .optional()
        .describe("Lọc theo nhóm tool-groups: core, browser, code, fb, meta, vps, db, agents, external..."),
      server: z
        .string()
        .optional()
        .describe("Lọc theo server: otter_core hoặc tên MCP ngoài trong mcp_config.json"),
    },
    async ({ query, limit, group, server }) => {
      const result = await searchTools(query, {
        limit,
        group,
        server,
        mcp,
        groupByToolName: groupMapOf(mcp),
      });
      onActivity?.({
        type: "mcp_search_tools",
        query,
        hits: result.results.length,
        totalIndexed: result.totalIndexed,
      });
      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(
              {
                ...result,
                hint: "Chọn tool phù hợp rồi gọi mcp_get_tool_schema(toolName) trước khi thực thi.",
              },
              null,
              2
            ),
          },
        ],
      };
    }
  );

  mcp.tool(
    "mcp_get_tool_schema",
    "Tải full inputSchema JSON Schema của một MCP tool theo tên chính xác (lấy từ mcp_search_tools). Dùng Progressive Discovery: chỉ tải schema khi thật sự cần gọi tool.",
    {
      toolName: z
        .string()
        .min(1)
        .describe("Tên tool chính xác, ví dụ: browser_open, code_search_text, github__search_repositories"),
    },
    async ({ toolName }) => {
      const entry = await getToolSchema(toolName, { mcp, groupByToolName: groupMapOf(mcp) });
      onActivity?.({ type: "mcp_get_tool_schema", toolName, found: Boolean(entry) });
      if (!entry) {
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({
                ok: false,
                error: `Không tìm thấy tool '${toolName}'. Hãy gọi mcp_search_tools trước.`,
              }),
            },
          ],
          isError: true,
        };
      }
      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify(
              {
                ok: true,
                name: entry.name,
                description: entry.description,
                group: entry.group,
                server: entry.server,
                enabled: entry.enabled,
                inputSchema: entry.inputSchema,
                hint: entry.enabled
                  ? "Gọi trực tiếp tool này với arguments đúng schema."
                  : "Tool đang tắt theo tool-groups — gọi tool_groups_set để bật nhóm trước.",
              },
              null,
              2
            ),
          },
        ],
      };
    }
  );
}
