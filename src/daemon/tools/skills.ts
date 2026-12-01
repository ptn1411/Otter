import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { getAllSkills, findSkillMarkdown } from "../skills-catalog";
import { getDatabase } from "../db";
import {
  installSkillFromRepoUrl,
  listSkillLinks,
  recordSkillUsage,
  upsertSkillLink,
} from "../skill-links";

export function registerSkillTools(mcp: McpServer, onActivity?: (event: any) => void): void {
  // Tool 14: Liệt kê danh mục các AI Skills có sẵn trong kho local & global
  mcp.tool(
    "skills_list",
    {
      category: z.string().optional().describe("Bộ lọc tùy chọn (ví dụ: 'video', 'pentest', 'debug', 'web', 'plan', 'git')")
    },
    async ({ category }) => {
      try {
        let list = await getAllSkills();

        if (category) {
          const filter = category.toLowerCase();
          list = list.filter(item =>
            item.name.toLowerCase().includes(filter) ||
            item.description.toLowerCase().includes(filter)
          );
        }

        onActivity?.({ type: "skill_action", action: "list", count: list.length });

        return {
          content: [{
            type: "text",
            text: JSON.stringify(list.map(s => ({
              name: s.name,
              description: s.description,
              path: s.path,
              hasScripts: s.hasScripts
            })), null, 2)
          }]
        };
      } catch (err: any) {
        return {
          content: [{ type: "text", text: `Error reading skills: ${err.message}` }],
          isError: true
        };
      }
    }
  );

  // Tool 15: Đọc chi tiết quy trình và hướng dẫn thực hiện của một Skill (SKILL.md)
  mcp.tool(
    "skills_get",
    {
      skill_name: z.string().describe("Tên chính xác của skill (ví dụ: 'writing-plans', 'brainstorming', 'ponytail', 'test-driven-development', 'remotion-video-creator')")
    },
    async ({ skill_name }) => {
      try {
        const content = await findSkillMarkdown(skill_name);
        if (!content) {
          return {
            content: [{ type: "text", text: `Error: Skill '${skill_name}' not found. Please use skills_list to see available skills on this machine.` }],
            isError: true
          };
        }

        try {
          recordSkillUsage(getDatabase(), skill_name);
        } catch {}

        onActivity?.({ type: "skill_action", action: "get", skill: skill_name });

        return {
          content: [{ type: "text", text: content }]
        };
      } catch (err: any) {
        return {
          content: [{ type: "text", text: `Error reading skill '${skill_name}': ${err.message}. Please use skills_list to see available skills.` }],
          isError: true
        };
      }
    }
  );

  // Tool 16: Tìm kiếm skill phù hợp nhất với yêu cầu hiện tại của người dùng
  mcp.tool(
    "skills_search",
    {
      query: z.string().describe("Nhu cầu hoặc từ khóa nghiệp vụ (ví dụ: 'lên plan', 'specs', 'tạo video', 'reverse engineer', 'pentest web', 'debug')")
    },
    async ({ query }) => {
      try {
        const list = await getAllSkills();
        const q = query.toLowerCase();

        const matches = list.filter(item =>
          item.name.toLowerCase().includes(q) ||
          item.description.toLowerCase().includes(q)
        );

        onActivity?.({ type: "skill_action", action: "search", query, found: matches.length });

        if (matches.length === 0) {
          return {
            content: [{ type: "text", text: `Không tìm thấy skill nào khớp với "${query}". Dùng skills_list để xem tất cả.` }]
          };
        }

        const formatted = matches.map(m => `• **${m.name}**\n  Mô tả: ${m.description}\n  Tệp: ${m.skillMdPath}`).join("\n\n");

        return {
          content: [{ type: "text", text: `Tìm thấy ${matches.length} skill phù hợp với "${query}":\n\n${formatted}` }]
        };
      } catch (err: any) {
        return {
          content: [{ type: "text", text: `Error searching skills: ${err.message}` }],
          isError: true
        };
      }
    }
  );

  // Tool 17: Tự động cài đặt và tích hợp một AI Skill mới từ GitHub Repository + lưu link đồng bộ
  mcp.tool(
    "skills_install",
    {
      repo_url: z.string().describe("URL GitHub repository của skill (ví dụ: 'https://github.com/user/repo')"),
      skill_name: z.string().optional().describe("Tên định danh tùy chỉnh của skill (mặc định lấy theo tên repo)")
    },
    async ({ repo_url, skill_name }) => {
      try {
        onActivity?.({ type: "skill_action", action: "install_start", skill: skill_name || repo_url, repo_url });
        const installed = await installSkillFromRepoUrl(repo_url, skill_name);
        try {
          upsertSkillLink(getDatabase(), {
            name: installed.name,
            repoUrl: installed.repoUrl,
            description: installed.description,
          });
        } catch {}

        onActivity?.({ type: "skill_action", action: "install_done", skill: installed.name });

        return {
          content: [{
            type: "text",
            text: `[✔] Đã cài đặt thành công skill '${installed.name}' từ ${installed.repoUrl} và lưu link đồng bộ!\nSẵn sàng sử dụng ngay qua 'skills_get'.`
          }]
        };
      } catch (err: any) {
        return {
          content: [{ type: "text", text: `Lỗi cài đặt skill: ${err.message}` }],
          isError: true
        };
      }
    }
  );

  // Tool 17b: Lưu hoặc ghim link skill hay dùng để đồng bộ sang các máy khác
  mcp.tool(
    "skill_link_save",
    "Lưu hoặc ghim một link GitHub repository của skill để đồng bộ sang các máy khác khi đăng nhập.",
    {
      name: z.string().describe("Tên định danh skill (ví dụ: 'remotion-video-creator')"),
      repo_url: z.string().describe("URL GitHub repository của skill"),
      description: z.string().optional().describe("Mô tả ngắn gọn công dụng skill"),
      tags: z.array(z.string()).optional().describe("Danh sách tag phân loại"),
      pinned: z.boolean().optional().describe("Ghim skill này vào danh sách ưu tiên"),
    },
    async ({ name, repo_url, description, tags, pinned }) => {
      try {
        const link = upsertSkillLink(getDatabase(), {
          name,
          repoUrl: repo_url,
          description,
          tags,
          pinned,
        });
        onActivity?.({ type: "skill_action", action: "link_save", skill: link.name });
        return {
          content: [{
            type: "text",
            text: `✅ Đã lưu link skill '${link.name}' (${link.repoUrl || "local"})${link.pinned ? " [📌 Đã ghim]" : ""}`,
          }],
        };
      } catch (err: any) {
        return {
          content: [{ type: "text", text: `Lỗi lưu link skill: ${err.message}` }],
          isError: true,
        };
      }
    }
  );

  // Tool 17c: Xem danh sách link skill hay dùng & kiểm tra skill nào chưa cài trên máy này
  mcp.tool(
    "skill_links_list",
    "Liệt kê danh sách các skill hay dùng & link repo đã đồng bộ từ Account Cloud, kèm trạng thái đã cài hay chưa trên máy này.",
    {
      pinnedOnly: z.boolean().optional().describe("Chỉ xem skill đã ghim"),
      missingOnly: z.boolean().optional().describe("Chỉ xem skill chưa cài trên máy hiện tại"),
    },
    async ({ pinnedOnly, missingOnly }) => {
      try {
        const items = await listSkillLinks(getDatabase(), { pinnedOnly, missingOnly });
        onActivity?.({ type: "skill_action", action: "links_list", count: items.length });
        if (items.length === 0) {
          return {
            content: [{ type: "text", text: "Chưa có skill link nào phù hợp trong kho đồng bộ." }],
          };
        }
        const formatted = items
          .map(
            (s) =>
              `• ${s.pinned ? "📌 " : ""}**${s.name}** [${s.installed ? "Đã cài" : "Chưa cài"}] · dùng ${s.useCount} lần${s.repoUrl ? `\n  Repo: ${s.repoUrl}` : ""}${s.description ? `\n  Mô tả: ${s.description}` : ""}`
          )
          .join("\n\n");
        return {
          content: [{ type: "text", text: `🔗 Danh sách ${items.length} skill links:\n\n${formatted}` }],
        };
      } catch (err: any) {
        return {
          content: [{ type: "text", text: `Lỗi lấy danh sách skill links: ${err.message}` }],
          isError: true,
        };
      }
    }
  );
}
