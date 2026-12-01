import { useCallback, useEffect, useState } from "react";
import { Grid } from "@astryxdesign/core/Grid";
import { VStack } from "@astryxdesign/core/VStack";
import { HStack } from "@astryxdesign/core/HStack";
import { Text } from "@astryxdesign/core/Text";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Badge } from "@astryxdesign/core/Badge";
import { List, ListItem } from "@astryxdesign/core/List";
import { TextInput } from "@astryxdesign/core/TextInput";
import { TextArea } from "@astryxdesign/core/TextArea";
import { Switch } from "@astryxdesign/core/Switch";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { PageHeader } from "../components/PageHeader";
import {
  apiDelete,
  apiGet,
  apiPost,
  fmtDate,
  type AccountSyncStatus,
  type AiMemoryCategory,
  type AiMemoryItem,
  type BookmarkItem,
  type SkillLinkItem,
} from "../api";

interface Props {
  busy: string | null;
  act: (key: string, fn: () => Promise<void>, okText?: string) => Promise<void>;
}

const MEMORY_CATEGORIES: Array<{ id: "all" | AiMemoryCategory; label: string }> = [
  { id: "all", label: "Tất cả" },
  { id: "preference", label: "Sở thích" },
  { id: "rule", label: "Quy tắc" },
  { id: "fact", label: "Sự kiện" },
  { id: "project", label: "Dự án" },
  { id: "note", label: "Ghi chú" },
];

export default function MemorySkillsTab({ busy, act }: Props) {
  const [section, setSection] = useState<"memories" | "bookmarks" | "skills">("memories");
  const [syncStatus, setSyncStatus] = useState<AccountSyncStatus | null>(null);

  // Memories state
  const [memories, setMemories] = useState<AiMemoryItem[]>([]);
  const [memFilter, setMemFilter] = useState<"all" | AiMemoryCategory>("all");
  const [memSearch, setMemSearch] = useState("");
  const [memTitle, setMemTitle] = useState("");
  const [memCategory, setMemCategory] = useState<AiMemoryCategory>("preference");
  const [memContent, setMemContent] = useState("");
  const [memTags, setMemTags] = useState("");
  const [memPinned, setMemPinned] = useState(true);

  // Bookmarks state
  const [bookmarks, setBookmarks] = useState<BookmarkItem[]>([]);
  const [bmSearch, setBmSearch] = useState("");
  const [bmUrl, setBmUrl] = useState("");
  const [bmTitle, setBmTitle] = useState("");
  const [bmDesc, setBmDesc] = useState("");
  const [bmTags, setBmTags] = useState("");

  // Skill Links state
  const [skillLinks, setSkillLinks] = useState<SkillLinkItem[]>([]);
  const [skName, setSkName] = useState("");
  const [skRepoUrl, setSkRepoUrl] = useState("");
  const [skDesc, setSkDesc] = useState("");
  const [skPinned, setSkPinned] = useState(true);

  const loadAll = useCallback(async () => {
    const [memRes, bmRes, skRes, stRes] = await Promise.all([
      apiGet<{ items?: AiMemoryItem[] }>(
        `/api/memories?category=${encodeURIComponent(memFilter)}${memSearch.trim() ? `&q=${encodeURIComponent(memSearch.trim())}` : ""}`
      ).catch(() => null),
      apiGet<{ items?: BookmarkItem[] }>(
        `/api/bookmarks${bmSearch.trim() ? `?q=${encodeURIComponent(bmSearch.trim())}` : ""}`
      ).catch(() => null),
      apiGet<{ items?: SkillLinkItem[] }>("/api/skill-links").catch(() => null),
      apiGet<AccountSyncStatus & { ok?: boolean }>("/api/account/sync/status").catch(() => null),
    ]);
    if (memRes) setMemories(memRes.items || []);
    if (bmRes) setBookmarks(bmRes.items || []);
    if (skRes) setSkillLinks(skRes.items || []);
    if (stRes) setSyncStatus(stRes);
  }, [memFilter, memSearch, bmSearch]);

  useEffect(() => {
    const t = setTimeout(() => void loadAll(), 0);
    return () => clearTimeout(t);
  }, [loadAll]);

  useEffect(() => {
    const onSynced = () => void loadAll();
    window.addEventListener("otter:account-synced", onSynced);
    return () => window.removeEventListener("otter:account-synced", onSynced);
  }, [loadAll]);

  const missingCount = skillLinks.filter((s) => !s.installed && s.repoUrl).length;

  return (
    <VStack gap={6}>
      <PageHeader
        title="Trí nhớ AI, Bookmarks & Skill Links"
        description="Kho tri thức cá nhân và link skill hay dùng được đồng bộ tự động giữa các máy qua tài khoản Otter."
        actions={
          <HStack gap={2} align="center" wrap="wrap">
            {syncStatus?.hasIdToken ? (
              <Badge
                variant="success"
                label={syncStatus.lastSyncAt ? `Đã sync ${fmtDate(syncStatus.lastSyncAt)}` : "Sẵn sàng sync"}
              />
            ) : (
              <Badge variant="neutral" label="Chưa đăng nhập" />
            )}
            <Button
              label="Đồng bộ ngay"
              size="sm"
              variant="secondary"
              isDisabled={!syncStatus?.hasIdToken}
              isLoading={busy === "mem-sync-now"}
              onClick={() =>
                act(
                  "mem-sync-now",
                  async () => {
                    await apiPost("/api/account/sync");
                    await loadAll();
                  },
                  "Đã đồng bộ dữ liệu với Account Cloud."
                )
              }
            />
          </HStack>
        }
      />

      <SegmentedControl
        label="Danh mục"
        value={section}
        onChange={(v) => setSection(v as "memories" | "bookmarks" | "skills")}
      >
        <SegmentedControlItem value="memories" label={`Trí nhớ AI (${memories.length})`} />
        <SegmentedControlItem value="bookmarks" label={`Bookmarks (${bookmarks.length})`} />
        <SegmentedControlItem
          value="skills"
          label={`Skill Links (${skillLinks.length}${missingCount ? ` · ${missingCount} thiếu` : ""})`}
        />
      </SegmentedControl>

      {section === "memories" && (
        <Grid columns={{ minWidth: 320, max: 2 }} gap={5} align="start">
          <Card padding={4}>
            <VStack gap={3}>
              <Text weight="semibold">Thêm trí nhớ AI mới</Text>
              <TextInput
                label="Tiêu đề"
                placeholder="Ví dụ: Luôn dùng pnpm cho dự án Node"
                value={memTitle}
                onChange={setMemTitle}
                isRequired
              />
              <SegmentedControl
                label="Phân loại"
                value={memCategory}
                onChange={(v) => setMemCategory(v as AiMemoryCategory)}
              >
                <SegmentedControlItem value="preference" label="Sở thích" />
                <SegmentedControlItem value="rule" label="Quy tắc" />
                <SegmentedControlItem value="fact" label="Sự kiện" />
                <SegmentedControlItem value="project" label="Dự án" />
                <SegmentedControlItem value="note" label="Ghi chú" />
              </SegmentedControl>
              <TextArea
                label="Nội dung trí nhớ"
                placeholder="Mô tả chi tiết để AI luôn nhớ khi làm việc..."
                value={memContent}
                onChange={setMemContent}
              />
              <TextInput
                label="Tags (cách nhau bởi dấu phẩy)"
                placeholder="workflow, coding, typescript"
                value={memTags}
                onChange={setMemTags}
              />
              <Switch label="Ghim lên đầu ngữ cảnh AI" value={memPinned} onChange={setMemPinned} />
              <HStack>
                <Button
                  label="Lưu trí nhớ"
                  variant="primary"
                  size="sm"
                  isDisabled={!memTitle.trim() || !memContent.trim()}
                  isLoading={busy === "mem-add"}
                  onClick={() =>
                    act(
                      "mem-add",
                      async () => {
                        await apiPost("/api/memories", {
                          title: memTitle.trim(),
                          category: memCategory,
                          content: memContent.trim(),
                          tags: memTags,
                          pinned: memPinned,
                        });
                        setMemTitle("");
                        setMemContent("");
                        setMemTags("");
                        await loadAll();
                      },
                      "Đã lưu trí nhớ AI."
                    )
                  }
                />
              </HStack>
            </VStack>
          </Card>

          <VStack gap={3}>
            <Card padding={3}>
              <VStack gap={3}>
                <TextInput
                  label="Tìm trí nhớ"
                  placeholder="Tìm theo từ khóa, nội dung, tag..."
                  value={memSearch}
                  onChange={setMemSearch}
                />
                <SegmentedControl
                  label="Lọc loại"
                  value={memFilter}
                  onChange={(v) => setMemFilter(v as "all" | AiMemoryCategory)}
                >
                  {MEMORY_CATEGORIES.map((c) => (
                    <SegmentedControlItem key={c.id} value={c.id} label={c.label} />
                  ))}
                </SegmentedControl>
              </VStack>
            </Card>

            {memories.length === 0 ? (
              <Card padding={4}>
                <EmptyState
                  title="Chưa có trí nhớ AI nào"
                  description="Thêm sở thích, quy tắc hoặc ngữ cảnh dự án bên cạnh để AI đồng bộ qua mọi thiết bị."
                />
              </Card>
            ) : (
              <Card padding={0}>
                <List hasDividers edge="bleed">
                  {memories.map((m) => (
                    <ListItem
                      key={m.id}
                      label={`${m.pinned ? "📌 " : ""}${m.title}`}
                      description={
                        <VStack gap={1}>
                          <Text type="supporting">{m.content}</Text>
                          <HStack gap={2} wrap="wrap">
                            <Badge variant="info" label={m.category} />
                            {m.tags.map((t) => (
                              <Badge key={t} variant="neutral" label={`#${t}`} />
                            ))}
                          </HStack>
                        </VStack>
                      }
                      endContent={
                        <HStack gap={2}>
                          <Button
                            label={m.pinned ? "Bỏ ghim" : "Ghim"}
                            variant="secondary"
                            size="sm"
                            isLoading={busy === `mem-pin-${m.id}`}
                            onClick={() =>
                              act(`mem-pin-${m.id}`, async () => {
                                await apiPost(`/api/memories/${encodeURIComponent(m.id)}/pin`, {
                                  pinned: !m.pinned,
                                });
                                await loadAll();
                              })
                            }
                          />
                          <Button
                            label="Xóa"
                            variant="destructive"
                            size="sm"
                            isLoading={busy === `mem-del-${m.id}`}
                            onClick={() =>
                              act(
                                `mem-del-${m.id}`,
                                async () => {
                                  await apiDelete(`/api/memories/${encodeURIComponent(m.id)}`);
                                  await loadAll();
                                },
                                "Đã xóa trí nhớ."
                              )
                            }
                          />
                        </HStack>
                      }
                    />
                  ))}
                </List>
              </Card>
            )}
          </VStack>
        </Grid>
      )}

      {section === "bookmarks" && (
        <Grid columns={{ minWidth: 320, max: 2 }} gap={5} align="start">
          <Card padding={4}>
            <VStack gap={3}>
              <Text weight="semibold">Lưu Bookmark mới</Text>
              <TextInput
                label="URL"
                placeholder="https://docs.example.com"
                value={bmUrl}
                onChange={setBmUrl}
                isRequired
              />
              <TextInput
                label="Tiêu đề"
                placeholder="Tài liệu hướng dẫn..."
                value={bmTitle}
                onChange={setBmTitle}
                isRequired
              />
              <TextArea label="Mô tả" placeholder="Ghi chú ngắn..." value={bmDesc} onChange={setBmDesc} />
              <TextInput
                label="Tags"
                placeholder="docs, api, tutorial"
                value={bmTags}
                onChange={setBmTags}
              />
              <HStack>
                <Button
                  label="Lưu Bookmark"
                  variant="primary"
                  size="sm"
                  isDisabled={!bmUrl.trim() || !bmTitle.trim()}
                  isLoading={busy === "bm-add"}
                  onClick={() =>
                    act(
                      "bm-add",
                      async () => {
                        await apiPost("/api/bookmarks", {
                          url: bmUrl.trim(),
                          title: bmTitle.trim(),
                          description: bmDesc.trim(),
                          tags: bmTags,
                        });
                        setBmUrl("");
                        setBmTitle("");
                        setBmDesc("");
                        setBmTags("");
                        await loadAll();
                      },
                      "Đã lưu bookmark."
                    )
                  }
                />
              </HStack>
            </VStack>
          </Card>

          <VStack gap={3}>
            <Card padding={3}>
              <TextInput
                label="Tìm Bookmark"
                placeholder="Tìm theo tiêu đề, URL, mô tả, tag..."
                value={bmSearch}
                onChange={setBmSearch}
              />
            </Card>
            {bookmarks.length === 0 ? (
              <Card padding={4}>
                <EmptyState
                  title="Chưa có bookmark nào"
                  description="Lưu các đường dẫn tài liệu hoặc tham khảo quan trọng để AI tìm lại nhanh chóng."
                />
              </Card>
            ) : (
              <Card padding={0}>
                <List hasDividers edge="bleed">
                  {bookmarks.map((b) => (
                    <ListItem
                      key={b.id}
                      label={b.title}
                      description={
                        <VStack gap={1}>
                          <Text type="supporting">{b.url}</Text>
                          {b.description && <Text type="supporting">{b.description}</Text>}
                        </VStack>
                      }
                      endContent={
                        <Button
                          label="Xóa"
                          variant="destructive"
                          size="sm"
                          isLoading={busy === `bm-del-${b.id}`}
                          onClick={() =>
                            act(
                              `bm-del-${b.id}`,
                              async () => {
                                await apiDelete(`/api/bookmarks/${encodeURIComponent(b.id)}`);
                                await loadAll();
                              },
                              "Đã xóa bookmark."
                            )
                          }
                        />
                      }
                    />
                  ))}
                </List>
              </Card>
            )}
          </VStack>
        </Grid>
      )}

      {section === "skills" && (
        <Grid columns={{ minWidth: 320, max: 2 }} gap={5} align="start">
          <Card padding={4}>
            <VStack gap={3}>
              <Text weight="semibold">Thêm Skill Link đồng bộ</Text>
              <TextInput
                label="Tên skill"
                placeholder="remotion-video-creator"
                value={skName}
                onChange={setSkName}
                isRequired
              />
              <TextInput
                label="URL GitHub repository"
                placeholder="https://github.com/user/otter-skill"
                value={skRepoUrl}
                onChange={setSkRepoUrl}
              />
              <TextArea
                label="Mô tả ngắn"
                placeholder="Công dụng của skill..."
                value={skDesc}
                onChange={setSkDesc}
              />
              <Switch label="Ghim skill ưu tiên" value={skPinned} onChange={setSkPinned} />
              <HStack>
                <Button
                  label="Lưu Skill Link"
                  variant="primary"
                  size="sm"
                  isDisabled={!skName.trim()}
                  isLoading={busy === "sk-add"}
                  onClick={() =>
                    act(
                      "sk-add",
                      async () => {
                        await apiPost("/api/skill-links", {
                          name: skName.trim(),
                          repoUrl: skRepoUrl.trim(),
                          description: skDesc.trim(),
                          pinned: skPinned,
                        });
                        setSkName("");
                        setSkRepoUrl("");
                        setSkDesc("");
                        await loadAll();
                      },
                      "Đã lưu skill link."
                    )
                  }
                />
              </HStack>
            </VStack>
          </Card>

          <VStack gap={3}>
            <Card padding={4}>
              <Switch
                label="Tự động cài nền các skill thiếu (có repo URL) khi đồng bộ"
                value={Boolean(syncStatus?.autoInstallSkills)}
                onChange={(v) =>
                  act("sk-auto-install", async () => {
                    const st = await apiPost<AccountSyncStatus>("/api/account/sync/settings", {
                      autoInstallSkills: v,
                    });
                    setSyncStatus(st);
                  })
                }
              />
            </Card>

            {skillLinks.length === 0 ? (
              <Card padding={4}>
                <EmptyState
                  title="Chưa có Skill Link nào được ghi nhận"
                  description="Khi bạn dùng skills_install / skills_get hoặc thêm thủ công bên cạnh, danh sách skill hay dùng sẽ đồng bộ tại đây."
                />
              </Card>
            ) : (
              <Card padding={0}>
                <List hasDividers edge="bleed">
                  {skillLinks.map((s) => (
                    <ListItem
                      key={s.id}
                      label={`${s.pinned ? "📌 " : ""}${s.name}`}
                      description={
                        <VStack gap={1}>
                          <Text type="supporting">
                            {`${s.useCount} lượt dùng${s.repoUrl ? ` · ${s.repoUrl}` : ""}`}
                          </Text>
                          {s.description && <Text type="supporting">{s.description}</Text>}
                        </VStack>
                      }
                      endContent={
                        <HStack gap={2} align="center" wrap="wrap">
                          <Badge
                            variant={s.installed ? "success" : "warning"}
                            label={s.installed ? "Đã cài" : "Chưa cài"}
                          />
                          {!s.installed && s.repoUrl && (
                            <Button
                              label="Cài đặt"
                              variant="primary"
                              size="sm"
                              isLoading={busy === `sk-install-${s.name}`}
                              onClick={() =>
                                act(
                                  `sk-install-${s.name}`,
                                  async () => {
                                    await apiPost(
                                      `/api/skill-links/${encodeURIComponent(s.name)}/install`
                                    );
                                    await loadAll();
                                  },
                                  `Đã cài xong skill ${s.name}.`
                                )
                              }
                            />
                          )}
                          <Button
                            label={s.pinned ? "Bỏ ghim" : "Ghim"}
                            variant="secondary"
                            size="sm"
                            isLoading={busy === `sk-pin-${s.name}`}
                            onClick={() =>
                              act(`sk-pin-${s.name}`, async () => {
                                await apiPost(
                                  `/api/skill-links/${encodeURIComponent(s.name)}/pin`,
                                  { pinned: !s.pinned }
                                );
                                await loadAll();
                              })
                            }
                          />
                          <Button
                            label="Xóa"
                            variant="destructive"
                            size="sm"
                            isLoading={busy === `sk-del-${s.name}`}
                            onClick={() =>
                              act(
                                `sk-del-${s.name}`,
                                async () => {
                                  await apiDelete(`/api/skill-links/${encodeURIComponent(s.name)}`);
                                  await loadAll();
                                },
                                "Đã xóa skill link."
                              )
                            }
                          />
                        </HStack>
                      }
                    />
                  ))}
                </List>
              </Card>
            )}
          </VStack>
        </Grid>
      )}
    </VStack>
  );
}
