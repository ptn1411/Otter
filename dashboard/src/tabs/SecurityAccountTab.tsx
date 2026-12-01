import { useCallback, useEffect, useState } from "react";
import { Grid } from "@astryxdesign/core/Grid";
import { VStack } from "@astryxdesign/core/VStack";
import { HStack } from "@astryxdesign/core/HStack";
import { Heading } from "@astryxdesign/core/Heading";
import { Text } from "@astryxdesign/core/Text";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Badge } from "@astryxdesign/core/Badge";
import { List, ListItem } from "@astryxdesign/core/List";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Banner } from "@astryxdesign/core/Banner";
import { Divider } from "@astryxdesign/core/Divider";
import { Avatar } from "@astryxdesign/core/Avatar";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { PageHeader } from "../components/PageHeader";
import { GoogleLogo } from "../components/Icons";
import { useAuth, firebaseErrorMessage } from "../auth";
import { apiGet, apiPost, fmtDate, type AccountSyncStatus, type OAuthClientInfo } from "../api";

interface Props {
  oauthClients: OAuthClientInfo[] | null;
  busy: string | null;
  act: (key: string, fn: () => Promise<void>, okText?: string) => Promise<void>;
}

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
  clientId?: string | null;
};

const BACKUP_KINDS = [
  { kind: "backup.bookmarks", label: "Bookmarks" },
  { kind: "backup.commands", label: "Custom commands" },
  { kind: "backup.fb_playbook", label: "FB Sales playbook" },
] as const;

export default function SecurityAccountTab({ oauthClients, busy, act }: Props) {
  const { user, isLoading, signInViaWebPortal, signInEmail, registerEmail, logout } = useAuth();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  const [cloudReady, setCloudReady] = useState(false);
  const [syncStatus, setSyncStatus] = useState<AccountSyncStatus | null>(null);
  const [devices, setDevices] = useState<CloudDevice[] | null>(null);
  const [audit, setAudit] = useState<AuditEvent[] | null>(null);
  const [passphrase, setPassphrase] = useState("");
  const [cloudMsg, setCloudMsg] = useState<string | null>(null);
  const [cloudErr, setCloudErr] = useState<string | null>(null);

  const refreshCloud = useCallback(async () => {
    if (!user) {
      setCloudReady(false);
      setSyncStatus(null);
      setDevices(null);
      setAudit(null);
      return;
    }
    try {
      const [st, syncSt] = await Promise.all([
        apiGet<{ ok: boolean; hasIdToken?: boolean }>("/api/account/status"),
        apiGet<AccountSyncStatus & { ok?: boolean }>("/api/account/sync/status").catch(() => null),
      ]);
      setCloudReady(Boolean(st.hasIdToken));
      if (syncSt) setSyncStatus(syncSt);
      if (!st.hasIdToken) return;
      const [dev, aud] = await Promise.all([
        apiGet<{ devices: CloudDevice[] }>("/api/account/devices").catch(() => ({ devices: [] })),
        apiGet<{ events: AuditEvent[] }>("/api/account/audit?limit=30").catch(() => ({ events: [] })),
      ]);
      setDevices(dev.devices || []);
      setAudit(aud.events || []);
    } catch {
      setCloudReady(false);
    }
  }, [user]);

  useEffect(() => {
    void refreshCloud();
  }, [refreshCloud]);

  useEffect(() => {
    const onSynced = () => void refreshCloud();
    window.addEventListener("otter:account-synced", onSynced);
    return () => window.removeEventListener("otter:account-synced", onSynced);
  }, [refreshCloud]);

  async function runAuth(fn: () => Promise<void>) {
    setAuthError(null);
    setAuthBusy(true);
    try {
      await fn();
      setPassword("");
    } catch (err) {
      setAuthError(firebaseErrorMessage(err));
    } finally {
      setAuthBusy(false);
    }
  }

  async function runCloud(fn: () => Promise<void>, ok?: string) {
    setCloudErr(null);
    setCloudMsg(null);
    try {
      await fn();
      if (ok) setCloudMsg(ok);
      await refreshCloud();
    } catch (err) {
      setCloudErr(err instanceof Error ? err.message : "Thao tác cloud thất bại");
    }
  }

  return (
    <VStack gap={6}>
      <PageHeader
        title="Tài khoản & Bảo mật"
        description="Đăng nhập tài khoản Firebase Otter, đồng bộ cấu hình cloud, backup mã hóa và quản lý thiết bị / OAuth."
      />

      <Grid columns={{ minWidth: 320, max: 2 }} gap={5} align="start">
        {/* Tài khoản Firebase */}
        <VStack gap={3}>
          <HStack justify="between" align="center" gap={2} wrap="wrap">
            <Heading level={2}>Tài khoản Firebase</Heading>
            <Badge
              variant={user ? "success" : "neutral"}
              label={user ? "Đã đăng nhập" : "Chưa đăng nhập"}
            />
          </HStack>

          <Card padding={5}>
            {isLoading ? (
              <Text type="supporting">Đang kiểm tra phiên đăng nhập…</Text>
            ) : user ? (
              <VStack gap={4}>
                <HStack gap={3} align="center">
                  <Avatar
                    src={user.photoURL || undefined}
                    name={user.displayName || user.email || "User"}
                    size="lg"
                  />
                  <VStack gap={0.5}>
                    <Text weight="semibold">{user.displayName || "Người dùng Otter"}</Text>
                    <Text type="supporting">{user.email}</Text>
                  </VStack>
                </HStack>
                <Divider />
                <Text type="supporting">
                  Otter là mã nguồn mở miễn phí (MIT). Tài khoản dùng để đồng bộ cấu hình, backup
                  mã hóa, thiết bị và nhật ký bảo mật giữa các máy của bạn.
                </Text>
                <HStack>
                  <Button
                    label="Đăng xuất"
                    variant="secondary"
                    size="sm"
                    isLoading={authBusy}
                    onClick={() => runAuth(logout)}
                  />
                </HStack>
              </VStack>
            ) : (
              <VStack gap={4}>
                <Text type="supporting">
                  Đăng nhập trên otter.gpt.io.vn (Google/email), rồi Otter tự chuyển về Dashboard
                  localhost. Cách này tránh lỗi domain Firebase trên máy local.
                </Text>
                {authError && <Banner status="error" title={authError} />}
                <Button
                  label="Đăng nhập trên otter.gpt.io.vn"
                  variant="primary"
                  size="md"
                  icon={<GoogleLogo size={18} />}
                  isLoading={authBusy}
                  onClick={() => {
                    setAuthError(null);
                    signInViaWebPortal();
                  }}
                />
                <Divider label="hoặc email ngay trên máy" />
                <TextInput
                  label="Email"
                  type="email"
                  placeholder="ban@domain.com"
                  value={email}
                  onChange={setEmail}
                  autoComplete="email"
                  isRequired
                />
                <TextInput
                  label="Mật khẩu"
                  type="password"
                  placeholder={mode === "register" ? "Tối thiểu 6 ký tự" : "Nhập mật khẩu"}
                  value={password}
                  onChange={setPassword}
                  autoComplete={mode === "login" ? "current-password" : "new-password"}
                  isRequired
                  onEnter={() =>
                    runAuth(() =>
                      mode === "login"
                        ? signInEmail(email, password)
                        : registerEmail(email, password)
                    )
                  }
                />
                <HStack gap={2} wrap="wrap">
                  <Button
                    label={mode === "login" ? "Đăng nhập" : "Tạo tài khoản"}
                    variant="primary"
                    size="md"
                    isDisabled={!email.trim() || !password}
                    isLoading={authBusy}
                    onClick={() =>
                      runAuth(() =>
                        mode === "login"
                          ? signInEmail(email, password)
                          : registerEmail(email, password)
                      )
                    }
                  />
                  <Button
                    label={mode === "login" ? "Tạo tài khoản mới" : "Đã có tài khoản"}
                    variant="ghost"
                    size="md"
                    onClick={() => {
                      setMode(mode === "login" ? "register" : "login");
                      setAuthError(null);
                    }}
                  />
                </HStack>
              </VStack>
            )}
          </Card>
        </VStack>

        {/* AI đã kết nối (OAuth 2.1) */}
        <VStack gap={3}>
          <HStack justify="between" align="center" gap={2}>
            <Heading level={2}>AI đã kết nối (OAuth 2.1)</Heading>
            <Badge variant="neutral" label={`${oauthClients?.length ?? 0} kết nối`} />
          </HStack>

          {oauthClients === null ? (
            <Card padding={4}>
              <EmptyState
                title="Chưa tải được danh sách OAuth"
                description="Kiểm tra kết nối tới daemon hoặc nhập Auth Token ở đầu trang."
              />
            </Card>
          ) : oauthClients.length === 0 ? (
            <Card padding={4}>
              <EmptyState
                title="Chưa có AI nào kết nối qua OAuth"
                description="Khi ChatGPT hoặc Claude kết nối bằng OAuth, chúng sẽ xuất hiện tại đây để bạn quản lý và thu hồi riêng từng ứng dụng. Token mới sẽ gắn otter_uid nếu bạn đã đăng nhập."
              />
            </Card>
          ) : (
            <Card padding={0}>
              <List hasDividers edge="bleed">
                {oauthClients.map((c) => (
                  <ListItem
                    key={c.clientId}
                    label={c.clientName || c.clientId}
                    description={
                      <Text type="supporting">
                        {`${c.activeTokens} token hoạt động · cấp cuối ${fmtDate(c.lastIssuedAt)}`}
                      </Text>
                    }
                    endContent={
                      <Button
                        label="Thu hồi"
                        variant="destructive"
                        size="sm"
                        isLoading={busy === `revoke-${c.clientId}`}
                        onClick={() =>
                          act(
                            `revoke-${c.clientId}`,
                            async () => {
                              await apiPost("/api/oauth/revoke", { client_id: c.clientId });
                            },
                            `Đã thu hồi quyền của ${c.clientName || c.clientId}.`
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

      {user && (
        <VStack gap={4}>
          <HStack justify="between" align="center" wrap="wrap" gap={2}>
            <Heading level={2}>Account Cloud</Heading>
            <Badge
              variant={cloudReady ? "success" : "warning"}
              label={cloudReady ? "Đã nối license cloud" : "Chưa có ID token"}
            />
          </HStack>
          {cloudMsg && <Banner status="success" title={cloudMsg} />}
          {cloudErr && <Banner status="error" title={cloudErr} />}

          {syncStatus?.pendingAccountSwitch && (
            <Banner
              status="warning"
              title="Phát hiện đổi tài khoản Firebase trên máy này"
              description={`Máy đang có dữ liệu của tài khoản trước (${syncStatus.pendingAccountSwitch.previousUid || "local"}). Chọn cách xử lý cho tài khoản mới (${syncStatus.pendingAccountSwitch.nextUid}) để tránh trộn nhầm trí nhớ AI:`}
              endContent={
                <HStack gap={2} wrap="wrap">
                  <Button
                    label="Dọn máy cũ & tải tài khoản mới"
                    variant="primary"
                    size="sm"
                    isLoading={busy === "switch-replace"}
                    onClick={() =>
                      act("switch-replace", async () => {
                        await runCloud(async () => {
                          await apiPost("/api/account/sync", { strategy: "pull_replace" });
                        }, "Đã dọn dữ liệu cũ và tải dữ liệu của tài khoản mới.");
                      })
                    }
                  />
                  <Button
                    label="Gộp dữ liệu máy này vào tài khoản mới"
                    variant="secondary"
                    size="sm"
                    isLoading={busy === "switch-merge"}
                    onClick={() =>
                      act("switch-merge", async () => {
                        await runCloud(async () => {
                          await apiPost("/api/account/sync", { strategy: "merge" });
                        }, "Đã gộp dữ liệu máy này với tài khoản mới.");
                      })
                    }
                  />
                </HStack>
              }
            />
          )}

          <Card padding={5}>
            <VStack gap={3}>
              <HStack justify="between" align="center" wrap="wrap" gap={2}>
                <Heading level={3}>Đồng bộ tự động (SQLite + Firestore)</Heading>
                <HStack gap={2} wrap="wrap">
                  <Badge
                    variant={syncStatus?.firestoreMirrored ? "success" : "info"}
                    label={syncStatus?.firestoreMirrored ? "SQLite + Firestore" : "SQLite Cloud"}
                  />
                  {syncStatus?.lastSyncAt && (
                    <Badge variant="neutral" label={`Sync cuối: ${fmtDate(syncStatus.lastSyncAt)}`} />
                  )}
                </HStack>
              </HStack>
              <Text type="supporting">
                Tự động đồng bộ khi đăng nhập và khi thay đổi: Trí nhớ AI, Bookmarks, Skill Links, Tool Groups/Favorites và Câu lệnh Slash.
              </Text>
              {syncStatus && (
                <HStack gap={2} wrap="wrap">
                  <Badge variant="neutral" label={`${syncStatus.counts.memories} trí nhớ AI`} />
                  <Badge variant="neutral" label={`${syncStatus.counts.bookmarks} bookmarks`} />
                  <Badge
                    variant={syncStatus.counts.missingSkills > 0 ? "warning" : "neutral"}
                    label={`${syncStatus.counts.skillLinks} skill links${syncStatus.counts.missingSkills > 0 ? ` (${syncStatus.counts.missingSkills} chưa cài)` : ""}`}
                  />
                  <Badge variant="neutral" label={`${syncStatus.counts.commands} lệnh slash`} />
                  <Badge variant="neutral" label={`${syncStatus.counts.toolPrefs} tool prefs`} />
                </HStack>
              )}
              {syncStatus?.lastError && (
                <Banner status="error" title="Lỗi đồng bộ gần nhất" description={syncStatus.lastError} />
              )}
              <HStack gap={2} wrap="wrap">
                <Button
                  label="Đồng bộ ngay"
                  variant="primary"
                  size="sm"
                  isDisabled={!cloudReady}
                  isLoading={busy === "cloud-sync-all"}
                  onClick={() =>
                    act("cloud-sync-all", async () => {
                      await runCloud(async () => {
                        await apiPost("/api/account/sync");
                      }, "Đã đồng bộ xong toàn bộ dữ liệu với server & Firestore.");
                    })
                  }
                />
              </HStack>
            </VStack>
          </Card>

          <Grid columns={{ minWidth: 280, max: 3 }} gap={4} align="start">
            <Card padding={5}>
              <VStack gap={3}>
                <Heading level={3}>Đồng bộ cấu hình</Heading>
                <Text type="supporting">
                  Đẩy / kéo tool-groups và mcp_config (env secrets được che khi đẩy lên cloud).
                </Text>
                <HStack gap={2} wrap="wrap">
                  <Button
                    label="Đẩy lên cloud"
                    variant="primary"
                    size="sm"
                    isLoading={busy === "cloud-push"}
                    onClick={() =>
                      act(
                        "cloud-push",
                        async () => {
                          await runCloud(async () => {
                            await apiPost("/api/account/config/push");
                          }, "Đã đẩy cấu hình lên cloud.");
                        }
                      )
                    }
                  />
                  <Button
                    label="Kéo về máy"
                    variant="secondary"
                    size="sm"
                    isLoading={busy === "cloud-pull"}
                    onClick={() =>
                      act(
                        "cloud-pull",
                        async () => {
                          await runCloud(async () => {
                            await apiPost("/api/account/config/pull");
                          }, "Đã kéo cấu hình về máy này.");
                        }
                      )
                    }
                  />
                </HStack>
              </VStack>
            </Card>

            <Card padding={5}>
              <VStack gap={3}>
                <Heading level={3}>Backup mã hóa</Heading>
                <Text type="supporting">
                  AES-256-GCM với passphrase chỉ bạn biết. Passphrase không được gửi lên server.
                </Text>
                <TextInput
                  label="Passphrase"
                  type="password"
                  placeholder="Tối thiểu 6 ký tự"
                  value={passphrase}
                  onChange={setPassphrase}
                  autoComplete="new-password"
                />
                {BACKUP_KINDS.map((b) => (
                  <HStack key={b.kind} gap={2} wrap="wrap" align="center">
                    <Text weight="semibold">{b.label}</Text>
                    <Button
                      label="Đẩy"
                      variant="secondary"
                      size="sm"
                      isDisabled={passphrase.length < 6}
                      onClick={() =>
                        void runCloud(async () => {
                          await apiPost("/api/account/backup/push", {
                            kind: b.kind,
                            passphrase,
                          });
                        }, `Đã backup ${b.label}.`)
                      }
                    />
                    <Button
                      label="Khôi phục"
                      variant="ghost"
                      size="sm"
                      isDisabled={!passphrase}
                      onClick={() =>
                        void runCloud(async () => {
                          await apiPost("/api/account/backup/pull", {
                            kind: b.kind,
                            passphrase,
                          });
                        }, `Đã khôi phục ${b.label}.`)
                      }
                    />
                  </HStack>
                ))}
              </VStack>
            </Card>

            <Card padding={5}>
              <VStack gap={3}>
                <Heading level={3}>Thiết bị của bạn</Heading>
                {!devices ? (
                  <Text type="supporting">Đang tải…</Text>
                ) : devices.length === 0 ? (
                  <EmptyState
                    title="Chưa có thiết bị"
                    description="Máy chạy daemon sẽ hiện sau heartbeat đầu tiên khi đã đăng nhập."
                  />
                ) : (
                  <List hasDividers>
                    {devices.map((d) => (
                      <ListItem
                        key={d.clientId}
                        label={d.hostname || d.clientId}
                        description={
                          <Text type="supporting">
                            {`${d.platform || "?"} · v${d.version || "?"} · ${d.online ? "online" : "offline"} · ${fmtDate(d.lastSeenAt)}`}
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
                              onClick={() =>
                                void runCloud(async () => {
                                  await apiPost("/api/account/devices/revoke", {
                                    clientId: d.clientId,
                                  });
                                }, `Đã thu hồi ${d.hostname || d.clientId}.`)
                              }
                            />
                          )
                        }
                      />
                    ))}
                  </List>
                )}
              </VStack>
            </Card>
          </Grid>

          <Card padding={5}>
            <VStack gap={3}>
              <HStack justify="between" align="center">
                <Heading level={3}>Nhật ký bảo mật (audit)</Heading>
                <Button
                  label="Làm mới"
                  variant="ghost"
                  size="sm"
                  onClick={() => void refreshCloud()}
                />
              </HStack>
              {!audit ? (
                <Text type="supporting">Đang tải…</Text>
              ) : audit.length === 0 ? (
                <Text type="supporting">Chưa có sự kiện.</Text>
              ) : (
                <List hasDividers>
                  {audit.map((e) => (
                    <ListItem
                      key={e.id}
                      label={e.action}
                      description={
                        <Text type="supporting">
                          {`${fmtDate(e.createdAt)}${e.detail ? ` · ${String(e.detail).slice(0, 120)}` : ""}`}
                        </Text>
                      }
                    />
                  ))}
                </List>
              )}
            </VStack>
          </Card>
        </VStack>
      )}
    </VStack>
  );
}
