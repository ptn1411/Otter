import { useCallback, useEffect, useState } from "react";
import { Section } from "@astryxdesign/core/Section";
import { VStack } from "@astryxdesign/core/VStack";
import { HStack } from "@astryxdesign/core/HStack";
import { Heading } from "@astryxdesign/core/Heading";
import { Text } from "@astryxdesign/core/Text";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Badge } from "@astryxdesign/core/Badge";
import { Banner } from "@astryxdesign/core/Banner";
import { List, ListItem } from "@astryxdesign/core/List";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Divider } from "@astryxdesign/core/Divider";
import { TextInput } from "@astryxdesign/core/TextInput";
import { TextArea } from "@astryxdesign/core/TextArea";
import { Switch } from "@astryxdesign/core/Switch";
import { Grid } from "@astryxdesign/core/Grid";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { useAuth } from "../auth";
import { LICENSE_API } from "../api";

type CloudDevice = {
  clientId: string;
  hostname?: string;
  platform?: string;
  version?: string;
  lastSeenAt?: string;
  online?: boolean;
  status?: string;
};

type AuditEvent = {
  id: string;
  action: string;
  detail?: string | null;
  createdAt: string;
};

type MemoryCategory = "preference" | "fact" | "rule" | "project" | "note";

type SyncMemory = {
  id: string;
  category: MemoryCategory;
  title: string;
  content: string;
  tags: string[];
  pinned: boolean;
  source?: string;
  createdAt: number;
  updatedAt: number;
  deletedAt?: number | null;
};

type SyncBookmark = {
  id: string;
  url: string;
  title: string;
  description?: string;
  tags: string[];
  createdAt: number;
  updatedAt: number;
  deletedAt?: number | null;
};

type SyncSkillLink = {
  id: string;
  name: string;
  repoUrl: string;
  description?: string;
  tags: string[];
  pinned: boolean;
  useCount: number;
  lastUsedAt?: number | null;
  createdAt: number;
  updatedAt: number;
  deletedAt?: number | null;
};

type SyncCommand = {
  id: string;
  slash: string;
  icon?: string;
  category?: string;
  title: string;
  description?: string;
  promptTemplate: string;
  isPinned: boolean;
  usageCount: number;
  createdAt: number;
  updatedAt: number;
  deletedAt?: number | null;
};

type SyncToolPref = {
  toolName: string;
  server: string;
  groupId?: string | null;
  pinned: boolean;
  useCount: number;
  lastUsedAt?: number | null;
  updatedAt: number;
  deletedAt?: number | null;
};

async function accountFetch(user: { getIdToken: (force?: boolean) => Promise<string> }, path: string, init?: RequestInit) {
  const idToken = await user.getIdToken();
  const res = await fetch(`${LICENSE_API}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
      ...(init?.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data?.ok === false) {
    throw new Error(data?.error || `HTTP ${res.status}`);
  }
  return data;
}

function fmt(ts?: string | null) {
  if (!ts) return "—";
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? ts : d.toLocaleString("vi-VN");
}

function parseItems<T>(blob: { payload?: string } | undefined): T[] {
  if (!blob?.payload) return [];
  try {
    const parsed = JSON.parse(blob.payload);
    if (Array.isArray(parsed?.items)) return parsed.items;
    if (Array.isArray(parsed)) return parsed;
  } catch {}
  return [];
}

function normalizeSlashClient(raw: string): string {
  const s = raw.trim().toLowerCase().replace(/^\/+/, "").replace(/[^a-z0-9_-]/g, "");
  return s ? `/${s}` : "";
}

export default function Account() {
  const { user, isLoading } = useAuth();
  const [devices, setDevices] = useState<CloudDevice[] | null>(null);
  const [audit, setAudit] = useState<AuditEvent[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const [tab, setTab] = useState<"memories" | "bookmarks" | "skills" | "commands" | "tools">("memories");
  const [memories, setMemories] = useState<SyncMemory[]>([]);
  const [bookmarks, setBookmarks] = useState<SyncBookmark[]>([]);
  const [skillLinks, setSkillLinks] = useState<SyncSkillLink[]>([]);
  const [commands, setCommands] = useState<SyncCommand[]>([]);
  const [toolPrefs, setToolPrefs] = useState<SyncToolPref[]>([]);
  const [disabledGroups, setDisabledGroups] = useState<string[]>([]);

  // Form states
  const [memTitle, setMemTitle] = useState("");
  const [memCat, setMemCat] = useState<MemoryCategory>("preference");
  const [memContent, setMemContent] = useState("");
  const [memPinned, setMemPinned] = useState(true);

  const [bmUrl, setBmUrl] = useState("");
  const [bmTitle, setBmTitle] = useState("");
  const [bmDesc, setBmDesc] = useState("");

  const [skName, setSkName] = useState("");
  const [skRepo, setSkRepo] = useState("");
  const [skDesc, setSkDesc] = useState("");
  const [skPinned, setSkPinned] = useState(true);

  const [cmdSlash, setCmdSlash] = useState("");
  const [cmdTitle, setCmdTitle] = useState("");
  const [cmdPrompt, setCmdPrompt] = useState("");

  const load = useCallback(async () => {
    if (!user) {
      setDevices(null);
      setAudit(null);
      return;
    }
    setErr(null);
    try {
      const [dev, aud, bundle] = await Promise.all([
        accountFetch(user, "/api/account/devices"),
        accountFetch(user, "/api/account/audit?limit=40"),
        accountFetch(user, "/api/account/sync/bundle").catch(() => ({ blobs: {} })),
      ]);
      setDevices(dev.devices || []);
      setAudit(aud.events || []);

      const blobs = bundle?.blobs || {};
      setMemories(parseItems<SyncMemory>(blobs["sync.ai_memories"]));
      setBookmarks(parseItems<SyncBookmark>(blobs["sync.bookmarks"]));
      setSkillLinks(parseItems<SyncSkillLink>(blobs["sync.skill_links"]));
      setCommands(parseItems<SyncCommand>(blobs["sync.commands"]));
      setToolPrefs(parseItems<SyncToolPref>(blobs["sync.tool_prefs"]));
      try {
        const tg = blobs["config.tool_groups"]?.payload
          ? JSON.parse(blobs["config.tool_groups"].payload)
          : {};
        setDisabledGroups(Array.isArray(tg.disabledGroups) ? tg.disabledGroups : []);
      } catch {
        setDisabledGroups([]);
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Không tải được Account Cloud");
    }
  }, [user]);

  useEffect(() => {
    void load();
  }, [load]);

  async function saveCloudList<T>(kind: string, nextItems: T[], okText: string, busyKey: string) {
    if (!user) return;
    setBusy(busyKey);
    setMsg(null);
    setErr(null);
    try {
      const res = await accountFetch(user, "/api/account/blob", {
        method: "POST",
        body: JSON.stringify({
          kind,
          payload: JSON.stringify({ version: 1, items: nextItems }),
          encrypted: false,
        }),
      });
      setMsg(`${okText}${res.firestoreMirrored ? " (Đã mirror Firestore)" : ""}`);
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Lưu dữ liệu cloud thất bại");
    } finally {
      setBusy(null);
    }
  }

  async function revoke(clientId: string) {
    if (!user) return;
    setBusy(clientId);
    setMsg(null);
    setErr(null);
    try {
      await accountFetch(user, "/api/account/devices/revoke", {
        method: "POST",
        body: JSON.stringify({ clientId, reason: "revoked_from_web" }),
      });
      setMsg("Đã thu hồi thiết bị. Máy đó sẽ mất identity sau heartbeat tiếp theo.");
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Thu hồi thất bại");
    } finally {
      setBusy(null);
    }
  }

  if (isLoading) {
    return (
      <Section paddingBlock={10} paddingInline={6}>
        <div className="otter-wrap-narrow">
          <Text>Đang kiểm tra phiên đăng nhập…</Text>
        </div>
      </Section>
    );
  }

  if (!user) {
    return (
      <Section paddingBlock={10} paddingInline={6}>
        <div className="otter-wrap-narrow">
          <Card padding={6}>
            <VStack gap={4}>
              <Heading level={1}>Tài khoản Otter</Heading>
              <Text type="supporting">
                Đăng nhập để quản lý Trí nhớ AI, Bookmarks, Skill Links, Lệnh Slash, thiết bị đã gắn và nhật ký bảo mật.
              </Text>
              <Button label="Đăng nhập" variant="primary" onClick={() => (window.location.hash = "#/login")} />
            </VStack>
          </Card>
        </div>
      </Section>
    );
  }

  const activeMemories = memories.filter((m) => !m.deletedAt);
  const activeBookmarks = bookmarks.filter((b) => !b.deletedAt);
  const activeSkills = skillLinks.filter((s) => !s.deletedAt);
  const activeCommands = commands.filter((c) => !c.deletedAt);
  const activeToolPrefs = toolPrefs.filter((t) => !t.deletedAt);

  return (
    <Section paddingBlock={10} paddingInline={6}>
      <div className="otter-wrap-narrow">
        <VStack gap={6}>
          <VStack gap={2}>
            <Heading level={1}>Tài khoản & Đồng bộ Cloud</Heading>
            <Text type="supporting">
              Dữ liệu của {user.email || user.uid} được lưu song song trên Server SQLite và Firestore, tự động đồng bộ về mọi máy khi đăng nhập.
            </Text>
          </VStack>

          {msg && <Banner status="success" title={msg} />}
          {err && <Banner status="error" title={err} />}

          {/* Cloud Sync Data Manager */}
          <Card padding={5}>
            <VStack gap={4}>
              <HStack justify="between" align="center" wrap="wrap" gap={2}>
                <Heading level={2}>Dữ liệu AI đã đồng bộ</Heading>
                <Button label="Tải lại" variant="ghost" size="sm" onClick={() => void load()} />
              </HStack>

              <SegmentedControl
                label="Kho đồng bộ"
                value={tab}
                onChange={(v) => setTab(v as typeof tab)}
              >
                <SegmentedControlItem value="memories" label={`Trí nhớ AI (${activeMemories.length})`} />
                <SegmentedControlItem value="bookmarks" label={`Bookmarks (${activeBookmarks.length})`} />
                <SegmentedControlItem value="skills" label={`Skill Links (${activeSkills.length})`} />
                <SegmentedControlItem value="commands" label={`Câu lệnh (${activeCommands.length})`} />
                <SegmentedControlItem value="tools" label={`Tools (${activeToolPrefs.length})`} />
              </SegmentedControl>

              {tab === "memories" && (
                <Grid columns={{ minWidth: 280, max: 2 }} gap={4} align="start">
                  <Card padding={4}>
                    <VStack gap={3}>
                      <Text weight="semibold">Thêm trí nhớ AI</Text>
                      <TextInput label="Tiêu đề" value={memTitle} onChange={setMemTitle} placeholder="VD: Quy tắc coding" />
                      <SegmentedControl
                        label="Loại"
                        value={memCat}
                        onChange={(v) => setMemCat(v as MemoryCategory)}
                      >
                        <SegmentedControlItem value="preference" label="Sở thích" />
                        <SegmentedControlItem value="rule" label="Quy tắc" />
                        <SegmentedControlItem value="fact" label="Sự kiện" />
                        <SegmentedControlItem value="project" label="Dự án" />
                        <SegmentedControlItem value="note" label="Ghi chú" />
                      </SegmentedControl>
                      <TextArea label="Nội dung" value={memContent} onChange={setMemContent} placeholder="Chi tiết cần AI ghi nhớ..." />
                      <Switch label="Ghim ưu tiên" value={memPinned} onChange={setMemPinned} />
                      <Button
                        label="Lưu lên Cloud"
                        variant="primary"
                        size="sm"
                        isDisabled={!memTitle.trim() || !memContent.trim()}
                        isLoading={busy === "web-mem-add"}
                        onClick={() => {
                          const now = Date.now();
                          const next: SyncMemory[] = [
                            {
                              id: `mem-${now}-${Math.random().toString(36).slice(2, 7)}`,
                              category: memCat,
                              title: memTitle.trim(),
                              content: memContent.trim(),
                              tags: [],
                              pinned: memPinned,
                              source: "web",
                              createdAt: now,
                              updatedAt: now,
                              deletedAt: null,
                            },
                            ...memories,
                          ];
                          void saveCloudList("sync.ai_memories", next, "Đã lưu trí nhớ AI lên Cloud.", "web-mem-add").then(() => {
                            setMemTitle("");
                            setMemContent("");
                          });
                        }}
                      />
                    </VStack>
                  </Card>

                  <VStack gap={2}>
                    {activeMemories.length === 0 ? (
                      <EmptyState title="Chưa có trí nhớ AI" description="Thêm từ đây hoặc từ Dashboard/AI." />
                    ) : (
                      <List hasDividers>
                        {activeMemories.map((m) => (
                          <ListItem
                            key={m.id}
                            label={`${m.pinned ? "📌 " : ""}[${m.category}] ${m.title}`}
                            description={<Text type="supporting">{m.content}</Text>}
                            endContent={
                              <HStack gap={2}>
                                <Button
                                  label={m.pinned ? "Bỏ ghim" : "Ghim"}
                                  size="sm"
                                  variant="secondary"
                                  isLoading={busy === `web-mem-pin-${m.id}`}
                                  onClick={() => {
                                    const now = Date.now();
                                    const next = memories.map((x) =>
                                      x.id === m.id ? { ...x, pinned: !x.pinned, updatedAt: now } : x
                                    );
                                    void saveCloudList("sync.ai_memories", next, "Đã cập nhật ghim trí nhớ.", `web-mem-pin-${m.id}`);
                                  }}
                                />
                                <Button
                                  label="Xóa"
                                  size="sm"
                                  variant="destructive"
                                  isLoading={busy === `web-mem-del-${m.id}`}
                                  onClick={() => {
                                    const now = Date.now();
                                    const next = memories.map((x) =>
                                      x.id === m.id ? { ...x, deletedAt: now, updatedAt: now } : x
                                    );
                                    void saveCloudList("sync.ai_memories", next, "Đã xóa trí nhớ.", `web-mem-del-${m.id}`);
                                  }}
                                />
                              </HStack>
                            }
                          />
                        ))}
                      </List>
                    )}
                  </VStack>
                </Grid>
              )}

              {tab === "bookmarks" && (
                <Grid columns={{ minWidth: 280, max: 2 }} gap={4} align="start">
                  <Card padding={4}>
                    <VStack gap={3}>
                      <Text weight="semibold">Thêm Bookmark</Text>
                      <TextInput label="URL" value={bmUrl} onChange={setBmUrl} placeholder="https://..." />
                      <TextInput label="Tiêu đề" value={bmTitle} onChange={setBmTitle} placeholder="Tên tài liệu..." />
                      <TextArea label="Mô tả" value={bmDesc} onChange={setBmDesc} placeholder="Ghi chú ngắn..." />
                      <Button
                        label="Lưu lên Cloud"
                        variant="primary"
                        size="sm"
                        isDisabled={!bmUrl.trim() || !bmTitle.trim()}
                        isLoading={busy === "web-bm-add"}
                        onClick={() => {
                          const now = Date.now();
                          const rawUrl = bmUrl.trim();
                          const url = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
                          const filtered = bookmarks.filter((b) => b.url.toLowerCase() !== url.toLowerCase());
                          const next: SyncBookmark[] = [
                            {
                              id: `bm-${now}-${Math.random().toString(36).slice(2, 7)}`,
                              url,
                              title: bmTitle.trim(),
                              description: bmDesc.trim(),
                              tags: [],
                              createdAt: now,
                              updatedAt: now,
                              deletedAt: null,
                            },
                            ...filtered,
                          ];
                          void saveCloudList("sync.bookmarks", next, "Đã lưu bookmark lên Cloud.", "web-bm-add").then(() => {
                            setBmUrl("");
                            setBmTitle("");
                            setBmDesc("");
                          });
                        }}
                      />
                    </VStack>
                  </Card>

                  <VStack gap={2}>
                    {activeBookmarks.length === 0 ? (
                      <EmptyState title="Chưa có bookmark" description="Lưu link tài liệu quan trọng để đồng bộ giữa các máy." />
                    ) : (
                      <List hasDividers>
                        {activeBookmarks.map((b) => (
                          <ListItem
                            key={b.id}
                            label={b.title}
                            description={<Text type="supporting">{b.url}</Text>}
                            endContent={
                              <Button
                                label="Xóa"
                                size="sm"
                                variant="destructive"
                                isLoading={busy === `web-bm-del-${b.id}`}
                                onClick={() => {
                                  const now = Date.now();
                                  const next = bookmarks.map((x) =>
                                    x.id === b.id ? { ...x, deletedAt: now, updatedAt: now } : x
                                  );
                                  void saveCloudList("sync.bookmarks", next, "Đã xóa bookmark.", `web-bm-del-${b.id}`);
                                }}
                              />
                            }
                          />
                        ))}
                      </List>
                    )}
                  </VStack>
                </Grid>
              )}

              {tab === "skills" && (
                <Grid columns={{ minWidth: 280, max: 2 }} gap={4} align="start">
                  <Card padding={4}>
                    <VStack gap={3}>
                      <Text weight="semibold">Thêm Skill Link</Text>
                      <TextInput label="Tên skill" value={skName} onChange={setSkName} placeholder="remotion-video-creator" />
                      <TextInput label="Repo URL" value={skRepo} onChange={setSkRepo} placeholder="https://github.com/..." />
                      <TextArea label="Mô tả" value={skDesc} onChange={setSkDesc} placeholder="Công dụng skill..." />
                      <Switch label="Ghim ưu tiên" value={skPinned} onChange={setSkPinned} />
                      <Button
                        label="Lưu Skill Link"
                        variant="primary"
                        size="sm"
                        isDisabled={!skName.trim()}
                        isLoading={busy === "web-sk-add"}
                        onClick={() => {
                          const now = Date.now();
                          const cleanName = skName.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
                          if (!cleanName) return;
                          const prev = skillLinks.find((s) => s.name === cleanName);
                          const rest = skillLinks.filter((s) => s.name !== cleanName);
                          const next: SyncSkillLink[] = [
                            {
                              id: prev?.id || `skl-${now}-${Math.random().toString(36).slice(2, 7)}`,
                              name: cleanName,
                              repoUrl: skRepo.trim() || prev?.repoUrl || "",
                              description: skDesc.trim() || prev?.description || "",
                              tags: prev?.tags || [],
                              pinned: skPinned,
                              useCount: prev?.useCount || 0,
                              lastUsedAt: prev?.lastUsedAt || null,
                              createdAt: prev?.createdAt || now,
                              updatedAt: now,
                              deletedAt: null,
                            },
                            ...rest,
                          ];
                          void saveCloudList("sync.skill_links", next, "Đã lưu skill link lên Cloud.", "web-sk-add").then(() => {
                            setSkName("");
                            setSkRepo("");
                            setSkDesc("");
                          });
                        }}
                      />
                    </VStack>
                  </Card>

                  <VStack gap={2}>
                    {activeSkills.length === 0 ? (
                      <EmptyState title="Chưa có skill link" description="Link skill bạn cài hoặc hay dùng sẽ tự đồng bộ tại đây." />
                    ) : (
                      <List hasDividers>
                        {activeSkills.map((s) => (
                          <ListItem
                            key={s.id}
                            label={`${s.pinned ? "📌 " : ""}${s.name}`}
                            description={
                              <Text type="supporting">
                                {`${s.useCount} lượt dùng${s.repoUrl ? ` · ${s.repoUrl}` : ""}`}
                              </Text>
                            }
                            endContent={
                              <HStack gap={2}>
                                <Button
                                  label={s.pinned ? "Bỏ ghim" : "Ghim"}
                                  size="sm"
                                  variant="secondary"
                                  isLoading={busy === `web-sk-pin-${s.id}`}
                                  onClick={() => {
                                    const now = Date.now();
                                    const next = skillLinks.map((x) =>
                                      x.id === s.id ? { ...x, pinned: !x.pinned, updatedAt: now } : x
                                    );
                                    void saveCloudList("sync.skill_links", next, "Đã cập nhật skill link.", `web-sk-pin-${s.id}`);
                                  }}
                                />
                                <Button
                                  label="Xóa"
                                  size="sm"
                                  variant="destructive"
                                  isLoading={busy === `web-sk-del-${s.id}`}
                                  onClick={() => {
                                    const now = Date.now();
                                    const next = skillLinks.map((x) =>
                                      x.id === s.id ? { ...x, deletedAt: now, updatedAt: now } : x
                                    );
                                    void saveCloudList("sync.skill_links", next, "Đã xóa skill link.", `web-sk-del-${s.id}`);
                                  }}
                                />
                              </HStack>
                            }
                          />
                        ))}
                      </List>
                    )}
                  </VStack>
                </Grid>
              )}

              {tab === "commands" && (
                <Grid columns={{ minWidth: 280, max: 2 }} gap={4} align="start">
                  <Card padding={4}>
                    <VStack gap={3}>
                      <Text weight="semibold">Thêm câu lệnh Slash</Text>
                      <TextInput label="Slash" value={cmdSlash} onChange={setCmdSlash} placeholder="/review" />
                      <TextInput label="Tiêu đề" value={cmdTitle} onChange={setCmdTitle} placeholder="Review code nhanh" />
                      <TextArea label="Prompt mẫu" value={cmdPrompt} onChange={setCmdPrompt} placeholder="Nội dung lệnh..." />
                      <Button
                        label="Lưu lệnh lên Cloud"
                        variant="primary"
                        size="sm"
                        isDisabled={!normalizeSlashClient(cmdSlash) || !cmdTitle.trim() || !cmdPrompt.trim()}
                        isLoading={busy === "web-cmd-add"}
                        onClick={() => {
                          const slash = normalizeSlashClient(cmdSlash);
                          if (!slash) return;
                          const now = Date.now();
                          const rest = commands.filter((c) => normalizeSlashClient(c.slash) !== slash);
                          const next: SyncCommand[] = [
                            {
                              id: `cmd-${now}-${Math.random().toString(36).slice(2, 7)}`,
                              slash,
                              icon: "⚡",
                              category: "Tập lệnh của tôi",
                              title: cmdTitle.trim(),
                              description: "",
                              promptTemplate: cmdPrompt.trim(),
                              isPinned: true,
                              usageCount: 0,
                              createdAt: now,
                              updatedAt: now,
                              deletedAt: null,
                            },
                            ...rest,
                          ];
                          void saveCloudList("sync.commands", next, "Đã lưu câu lệnh lên Cloud.", "web-cmd-add").then(() => {
                            setCmdSlash("");
                            setCmdTitle("");
                            setCmdPrompt("");
                          });
                        }}
                      />
                    </VStack>
                  </Card>

                  <VStack gap={2}>
                    {activeCommands.length === 0 ? (
                      <EmptyState title="Chưa có câu lệnh nào" description="Các câu lệnh slash tùy chỉnh của bạn sẽ hiện ở đây." />
                    ) : (
                      <List hasDividers>
                        {activeCommands.map((c) => (
                          <ListItem
                            key={c.id}
                            label={`${c.isPinned ? "📌 " : ""}${c.slash} — ${c.title}`}
                            description={
                              <Text type="supporting">
                                {`${c.usageCount} lượt dùng · ${c.promptTemplate.slice(0, 100)}`}
                              </Text>
                            }
                            endContent={
                              <HStack gap={2}>
                                <Button
                                  label={c.isPinned ? "Bỏ ghim" : "Ghim"}
                                  size="sm"
                                  variant="secondary"
                                  isLoading={busy === `web-cmd-pin-${c.id}`}
                                  onClick={() => {
                                    const now = Date.now();
                                    const next = commands.map((x) =>
                                      x.id === c.id ? { ...x, isPinned: !x.isPinned, updatedAt: now } : x
                                    );
                                    void saveCloudList("sync.commands", next, "Đã cập nhật lệnh.", `web-cmd-pin-${c.id}`);
                                  }}
                                />
                                <Button
                                  label="Xóa"
                                  size="sm"
                                  variant="destructive"
                                  isLoading={busy === `web-cmd-del-${c.id}`}
                                  onClick={() => {
                                    const now = Date.now();
                                    const next = commands.map((x) =>
                                      x.id === c.id ? { ...x, deletedAt: now, updatedAt: now } : x
                                    );
                                    void saveCloudList("sync.commands", next, "Đã xóa câu lệnh.", `web-cmd-del-${c.id}`);
                                  }}
                                />
                              </HStack>
                            }
                          />
                        ))}
                      </List>
                    )}
                  </VStack>
                </Grid>
              )}

              {tab === "tools" && (
                <VStack gap={4}>
                  <VStack gap={2}>
                    <Text weight="semibold">Nhóm Tool đang tắt trên Cloud</Text>
                    {disabledGroups.length === 0 ? (
                      <Text type="supporting">Tất cả nhóm tool mặc định đang được bật.</Text>
                    ) : (
                      <HStack gap={2} wrap="wrap">
                        {disabledGroups.map((g) => (
                          <Badge key={g} variant="warning" label={g} />
                        ))}
                      </HStack>
                    )}
                  </VStack>
                  <Divider />
                  <VStack gap={2}>
                    <Text weight="semibold">Tool hay dùng & đã ghim</Text>
                    {activeToolPrefs.length === 0 ? (
                      <EmptyState title="Chưa có dữ liệu tool" description="Thống kê tool từ các máy đăng nhập sẽ đồng bộ về đây." />
                    ) : (
                      <List hasDividers>
                        {activeToolPrefs.map((tp) => (
                          <ListItem
                            key={tp.toolName}
                            label={`${tp.pinned ? "📌 " : ""}${tp.toolName}`}
                            description={
                              <Text type="supporting">
                                {`${tp.server}${tp.groupId ? ` · nhóm ${tp.groupId}` : ""} · ${tp.useCount} lượt dùng`}
                              </Text>
                            }
                            endContent={
                              <Button
                                label={tp.pinned ? "Bỏ ghim" : "Ghim"}
                                size="sm"
                                variant="secondary"
                                isLoading={busy === `web-tp-${tp.toolName}`}
                                onClick={() => {
                                  const now = Date.now();
                                  const next = toolPrefs.map((x) =>
                                    x.toolName === tp.toolName ? { ...x, pinned: !x.pinned, updatedAt: now } : x
                                  );
                                  void saveCloudList("sync.tool_prefs", next, "Đã cập nhật tool ưu tiên.", `web-tp-${tp.toolName}`);
                                }}
                              />
                            }
                          />
                        ))}
                      </List>
                    )}
                  </VStack>
                </VStack>
              )}
            </VStack>
          </Card>

          <Card padding={5}>
            <VStack gap={4}>
              <HStack justify="between" align="center" wrap="wrap" gap={2}>
                <Heading level={2}>Thiết bị</Heading>
                <Button label="Làm mới" variant="ghost" size="sm" onClick={() => void load()} />
              </HStack>
              {!devices ? (
                <Text type="supporting">Đang tải…</Text>
              ) : devices.length === 0 ? (
                <EmptyState
                  title="Chưa có thiết bị"
                  description="Chạy Otter Daemon và đăng nhập trên Dashboard local để máy xuất hiện tại đây."
                />
              ) : (
                <List hasDividers>
                  {devices.map((d) => (
                    <ListItem
                      key={d.clientId}
                      label={d.hostname || d.clientId}
                      description={
                        <Text type="supporting">
                          {`${d.platform || "?"} · v${d.version || "?"} · ${d.online ? "online" : "offline"} · ${fmt(d.lastSeenAt)}`}
                        </Text>
                      }
                      endContent={
                        d.status === "revoked" ? (
                          <Badge variant="error" label="Đã thu hồi" />
                        ) : (
                          <Button
                            label="Thu hồi"
                            variant="destructive"
                            size="sm"
                            isLoading={busy === d.clientId}
                            onClick={() => void revoke(d.clientId)}
                          />
                        )
                      }
                    />
                  ))}
                </List>
              )}
            </VStack>
          </Card>

          <Card padding={5}>
            <VStack gap={4}>
              <Heading level={2}>Nhật ký bảo mật</Heading>
              <Divider />
              {!audit ? (
                <Text type="supporting">Đang tải…</Text>
              ) : audit.length === 0 ? (
                <Text type="supporting">Chưa có sự kiện audit.</Text>
              ) : (
                <List hasDividers>
                  {audit.map((e) => (
                    <ListItem
                      key={e.id}
                      label={e.action}
                      description={
                        <Text type="supporting">
                          {`${fmt(e.createdAt)}${e.detail ? ` · ${String(e.detail).slice(0, 140)}` : ""}`}
                        </Text>
                      }
                    />
                  ))}
                </List>
              )}
            </VStack>
          </Card>
        </VStack>
      </div>
    </Section>
  );
}
