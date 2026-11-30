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

export default function Account() {
  const { user, isLoading } = useAuth();
  const [devices, setDevices] = useState<CloudDevice[] | null>(null);
  const [audit, setAudit] = useState<AuditEvent[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!user) {
      setDevices(null);
      setAudit(null);
      return;
    }
    setErr(null);
    try {
      const [dev, aud] = await Promise.all([
        accountFetch(user, "/api/account/devices"),
        accountFetch(user, "/api/account/audit?limit=40"),
      ]);
      setDevices(dev.devices || []);
      setAudit(aud.events || []);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Không tải được Account Cloud");
    }
  }, [user]);

  useEffect(() => {
    void load();
  }, [load]);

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
                Đăng nhập để xem thiết bị đã gắn với tài khoản, thu hồi máy mất kiểm soát và xem nhật
                ký bảo mật (audit).
              </Text>
              <Button label="Đăng nhập" variant="primary" onClick={() => (window.location.hash = "#/login")} />
            </VStack>
          </Card>
        </div>
      </Section>
    );
  }

  return (
    <Section paddingBlock={10} paddingInline={6}>
      <div className="otter-wrap-narrow">
        <VStack gap={6}>
          <VStack gap={2}>
            <Heading level={1}>Tài khoản & thiết bị</Heading>
            <Text type="supporting">
              Quản lý các máy Otter Daemon gắn với {user.email || user.uid}. Thu hồi sẽ ngắt identity
              trên máy đó sau heartbeat tiếp theo.
            </Text>
          </VStack>

          {msg && <Banner status="success" title={msg} />}
          {err && <Banner status="error" title={err} />}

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
