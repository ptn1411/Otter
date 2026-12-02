import { useCallback, useEffect, useMemo, useState } from "react";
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
import { TextArea } from "@astryxdesign/core/TextArea";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Banner } from "@astryxdesign/core/Banner";
import { Switch } from "@astryxdesign/core/Switch";
import { Divider } from "@astryxdesign/core/Divider";
import { Selector } from "@astryxdesign/core/Selector";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { CheckboxInput } from "@astryxdesign/core/CheckboxInput";
import { PageHeader } from "../components/PageHeader";
import {
  apiDelete,
  apiGet,
  apiPatch,
  apiPost,
  type BrowserEmulationItem,
  type BrowserEngineInfo,
  type BrowserExtensionItem,
  type BrowserGroupItem,
  type ChromeProfileItem,
  type DetectedBrowserInfo,
  type DisplayItem,
  type ManagedBrowserProfile,
  type ProxyCheckResult,
  type RunningBrowserItem,
  type VirtualDevicePresetItem,
} from "../api";

interface Props {
  busy: string | null;
  act: (key: string, fn: () => Promise<void>, okText?: string) => Promise<void>;
}

const TIMEZONE_OPTIONS = [
  { value: "Asia/Ho_Chi_Minh", label: "Asia/Ho_Chi_Minh (+07:00)" },
  { value: "Asia/Bangkok", label: "Asia/Bangkok (+07:00)" },
  { value: "Asia/Singapore", label: "Asia/Singapore (+08:00)" },
  { value: "Asia/Tokyo", label: "Asia/Tokyo (+09:00)" },
  { value: "America/New_York", label: "America/New_York (-05:00)" },
  { value: "America/Los_Angeles", label: "America/Los_Angeles (-08:00)" },
  { value: "Europe/London", label: "Europe/London (+00:00)" },
  { value: "Europe/Berlin", label: "Europe/Berlin (+01:00)" },
  { value: "UTC", label: "UTC (+00:00)" },
];

const LOCALE_OPTIONS = [
  { value: "vi-VN", label: "Tiếng Việt (vi-VN)" },
  { value: "en-US", label: "English - US (en-US)" },
  { value: "en-GB", label: "English - UK (en-GB)" },
  { value: "ja-JP", label: "日本語 (ja-JP)" },
  { value: "ko-KR", label: "한국어 (ko-KR)" },
  { value: "zh-CN", label: "中文 (zh-CN)" },
  { value: "de-DE", label: "Deutsch (de-DE)" },
];

const ARRANGE_MODES = [
  { value: "auto", label: "Lưới tự động (Auto)" },
  { value: "grid", label: "Lưới cố định (Grid)" },
  { value: "cascade", label: "Xếp bậc thang (Cascade)" },
];

interface ProfileDraft {
  id?: string;
  name: string;
  groupId: string;
  browserPath: string;
  startupUrl: string;
  notes: string;
  proxyString: string;
  timezoneMode: "auto_ip" | "custom";
  timezone: string;
  locale: string;
  webrtcMode: "default" | "disable_non_proxied_udp" | "disabled";
  geolocationMode: "off" | "custom";
  latitude: string;
  longitude: string;
  deviceSpoofEnabled: boolean;
  devicePresetId: string;
  canvasNoise: boolean;
  webglNoise: boolean;
  audioNoise: boolean;
  clientRectNoise: boolean;
  mediaDevicesMasked: boolean;
  noiseSeed: number;
  useDefaultExtensions: boolean;
  extensionIds: string[];
}

function emptyDraft(defaultGroupId = "grp-default", preset?: VirtualDevicePresetItem): ProfileDraft {
  return {
    name: "",
    groupId: defaultGroupId,
    browserPath: "",
    startupUrl: "",
    notes: "",
    proxyString: "",
    timezoneMode: "auto_ip",
    timezone: "Asia/Ho_Chi_Minh",
    locale: "vi-VN",
    webrtcMode: "disable_non_proxied_udp",
    geolocationMode: "off",
    latitude: "",
    longitude: "",
    deviceSpoofEnabled: true,
    devicePresetId: preset?.id || "win-rtx4070-pc",
    canvasNoise: true,
    webglNoise: true,
    audioNoise: true,
    clientRectNoise: true,
    mediaDevicesMasked: true,
    noiseSeed: 0,
    useDefaultExtensions: true,
    extensionIds: [],
  };
}

function draftFromProfile(p: ManagedBrowserProfile): ProfileDraft {
  let proxyString = "";
  if (p.proxy.type !== "none" && p.proxy.host && p.proxy.port) {
    proxyString = `${p.proxy.type}://${p.proxy.host}:${p.proxy.port}${p.proxy.username ? `:${p.proxy.username}:` : ""}`;
  }
  return {
    id: p.id,
    name: p.name,
    groupId: p.groupId || "grp-default",
    browserPath: p.browserPath || "",
    startupUrl: p.startupUrl || "",
    notes: p.notes || "",
    proxyString,
    timezoneMode: p.emulation.timezoneMode,
    timezone: p.emulation.timezone || "Asia/Ho_Chi_Minh",
    locale: p.emulation.locale || "vi-VN",
    webrtcMode: p.emulation.webrtcMode,
    geolocationMode: p.emulation.geolocationMode,
    latitude: p.emulation.latitude !== undefined ? String(p.emulation.latitude) : "",
    longitude: p.emulation.longitude !== undefined ? String(p.emulation.longitude) : "",
    deviceSpoofEnabled: p.emulation.deviceSpoofEnabled !== false,
    devicePresetId: p.emulation.devicePresetId || "win-rtx4070-pc",
    canvasNoise: p.emulation.canvasMode !== "real",
    webglNoise: p.emulation.webglMode !== "real",
    audioNoise: p.emulation.audioMode !== "real",
    clientRectNoise: p.emulation.clientRectMode !== "real",
    mediaDevicesMasked: p.emulation.mediaDevicesMasked !== false,
    noiseSeed: p.emulation.noiseSeed || 0,
    useDefaultExtensions: p.useDefaultExtensions,
    extensionIds: [...p.extensionIds],
  };
}

export default function BrowserTab({ busy, act }: Props) {
  const [section, setSection] = useState<string>("profiles");

  // CDP Engine & Local Chrome state (existing)
  const [engine, setEngine] = useState<BrowserEngineInfo | null>(null);
  const [engineMode, setEngineMode] = useState<string>("cdp");
  const [headless, setHeadless] = useState<boolean>(false);
  const [hud, setHud] = useState<boolean>(true);
  const [autoClose, setAutoClose] = useState<boolean>(true);
  const [cdpPort, setCdpPort] = useState<string>("9222");
  const [wsEndpoint, setWsEndpoint] = useState<string>("");
  const [benchmarkText, setBenchmarkText] = useState<string | null>(null);
  const [chromeProfiles, setChromeProfiles] = useState<ChromeProfileItem[]>([]);
  const [customBrowserPath, setCustomBrowserPath] = useState("");
  const [customProfile, setCustomProfile] = useState("");
  const [customUrl, setCustomUrl] = useState("https://chatgpt.com");

  // Multi-Instance Browser Manager state
  const [browsers, setBrowsers] = useState<DetectedBrowserInfo[]>([]);
  const [displays, setDisplays] = useState<DisplayItem[]>([]);
  const [groups, setGroups] = useState<BrowserGroupItem[]>([]);
  const [profiles, setProfiles] = useState<ManagedBrowserProfile[]>([]);
  const [running, setRunning] = useState<RunningBrowserItem[]>([]);
  const [extensions, setExtensions] = useState<BrowserExtensionItem[]>([]);
  const [devices, setDevices] = useState<VirtualDevicePresetItem[]>([]);

  const [selectedGroupId, setSelectedGroupId] = useState<string>("all");
  const [selectedProfileIds, setSelectedProfileIds] = useState<string[]>([]);
  const [selectedDisplayId, setSelectedDisplayId] = useState<string>("0");
  const [arrangeMode, setArrangeMode] = useState<string>("auto");
  const [newGroupName, setNewGroupName] = useState("");

  // Profile editor dialog
  const [editorOpen, setEditorOpen] = useState(false);
  const [draft, setDraft] = useState<ProfileDraft>(() => emptyDraft());
  const [proxyCheck, setProxyCheck] = useState<ProxyCheckResult | null>(null);

  // Extension import input
  const [extImportPath, setExtImportPath] = useState("");

  const loadAll = useCallback(async () => {
    const [eng, prof, det, disp, grp, mgrProf, runRes, extRes, devRes] = await Promise.all([
      apiGet<BrowserEngineInfo>("/api/activity/v1/browser/engine").catch(() => null),
      apiGet<{ profiles?: ChromeProfileItem[] }>("/api/chrome/profiles").catch(() => null),
      apiGet<{ browsers?: DetectedBrowserInfo[] }>("/api/activity/v1/browser-manager/browsers").catch(() => null),
      apiGet<{ displays?: DisplayItem[] }>("/api/activity/v1/browser-manager/displays").catch(() => null),
      apiGet<{ groups?: BrowserGroupItem[] }>("/api/activity/v1/browser-manager/groups").catch(() => null),
      apiGet<{ profiles?: ManagedBrowserProfile[] }>("/api/activity/v1/browser-manager/profiles").catch(() => null),
      apiGet<{ running?: RunningBrowserItem[] }>("/api/activity/v1/browser-manager/running").catch(() => null),
      apiGet<{ extensions?: BrowserExtensionItem[] }>("/api/activity/v1/browser-manager/extensions").catch(() => null),
      apiGet<{ devices?: VirtualDevicePresetItem[] }>("/api/activity/v1/browser-manager/devices").catch(() => null),
    ]);
    if (eng) {
      setEngine(eng);
      if (eng.mode) setEngineMode(eng.mode);
      if (typeof eng.headless === "boolean") setHeadless(eng.headless);
      if (typeof eng.hud === "boolean") setHud(eng.hud);
      if (typeof eng.autoClose === "boolean") setAutoClose(eng.autoClose);
      if (eng.port) setCdpPort(String(eng.port));
      if (eng.wsEndpoint) setWsEndpoint(eng.wsEndpoint);
    }
    if (prof) setChromeProfiles(prof.profiles || []);
    if (det?.browsers) setBrowsers(det.browsers);
    if (disp?.displays) {
      setDisplays(disp.displays);
      if (disp.displays.length > 0 && !disp.displays.some((d) => String(d.id) === selectedDisplayId)) {
        setSelectedDisplayId(String(disp.displays[0]!.id));
      }
    }
    if (grp?.groups) setGroups(grp.groups);
    if (mgrProf?.profiles) setProfiles(mgrProf.profiles);
    if (runRes?.running) setRunning(runRes.running);
    if (extRes?.extensions) setExtensions(extRes.extensions);
    if (devRes?.devices) setDevices(devRes.devices);
  }, [selectedDisplayId]);

  useEffect(() => {
    const t = setTimeout(() => void loadAll(), 0);
    return () => clearTimeout(t);
  }, [loadAll]);

  const runningById = useMemo(() => {
    const map = new Map<string, RunningBrowserItem>();
    for (const r of running) map.set(r.profileId, r);
    return map;
  }, [running]);

  const groupNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const g of groups) map.set(g.id, g.name);
    return map;
  }, [groups]);

  const filteredProfiles = useMemo(() => {
    if (selectedGroupId === "all") return profiles;
    return profiles.filter((p) => p.groupId === selectedGroupId);
  }, [profiles, selectedGroupId]);

  const groupFilterOptions = useMemo(
    () => [{ value: "all", label: `Tất cả nhóm (${profiles.length})` }, ...groups.map((g) => ({ value: g.id, label: g.name }))],
    [groups, profiles.length],
  );

  const browserOptions = useMemo(
    () => [
      { value: "", label: "Tự động chọn trình duyệt tốt nhất" },
      ...browsers.map((b) => ({
        value: b.path,
        label: `${b.name}${b.version ? ` (${b.version})` : ""}`,
      })),
    ],
    [browsers],
  );

  const displayOptions = useMemo(
    () => displays.map((d) => ({ value: String(d.id), label: d.label })),
    [displays],
  );

  const toggleSelectProfile = (id: string, checked: boolean) => {
    setSelectedProfileIds((prev) => (checked ? (prev.includes(id) ? prev : [...prev, id]) : prev.filter((x) => x !== id)));
  };

  const openCreateEditor = () => {
    setProxyCheck(null);
    const groupId = selectedGroupId !== "all" ? selectedGroupId : groups[0]?.id || "grp-default";
    setDraft(emptyDraft(groupId, devices[0]));
    setEditorOpen(true);
    void apiPost<{ preset?: VirtualDevicePresetItem; emulation?: BrowserEmulationItem }>(
      "/api/activity/v1/browser-manager/devices/random",
      {},
    )
      .then((res) => {
        if (res?.preset) {
          setDraft((d) =>
            d.id
              ? d
              : {
                  ...d,
                  devicePresetId: res.preset!.id,
                  noiseSeed: res.emulation?.noiseSeed || d.noiseSeed,
                },
          );
        }
      })
      .catch(() => {});
  };

  const openEditEditor = (p: ManagedBrowserProfile) => {
    setProxyCheck(null);
    setDraft(draftFromProfile(p));
    setEditorOpen(true);
  };

  const selectedDevicePreset = useMemo(
    () => devices.find((d) => d.id === draft.devicePresetId) ?? devices[0],
    [devices, draft.devicePresetId],
  );

  const buildProfilePayload = (d: ProfileDraft) => {
    const preset = devices.find((x) => x.id === d.devicePresetId);
    const emulation: Partial<BrowserEmulationItem> = {
      timezoneMode: d.timezoneMode,
      timezone: d.timezone,
      locale: d.locale,
      webrtcMode: d.webrtcMode,
      geolocationMode: d.geolocationMode,
      ...(d.geolocationMode === "custom" && d.latitude.trim() && d.longitude.trim()
        ? { latitude: Number(d.latitude), longitude: Number(d.longitude), accuracy: 50 }
        : {}),
      deviceSpoofEnabled: d.deviceSpoofEnabled,
      devicePresetId: d.devicePresetId,
      ...(preset
        ? {
            deviceLabel: preset.shortLabel,
            deviceOs: preset.os,
            platform: preset.platform,
            hardwareConcurrency: preset.hardwareConcurrency,
            deviceMemory: preset.deviceMemory,
            screenWidth: preset.screenWidth,
            screenHeight: preset.screenHeight,
            devicePixelRatio: preset.devicePixelRatio,
            webglVendor: preset.webglVendor,
            webglRenderer: preset.webglRenderer,
            mediaAudioInputs: preset.mediaAudioInputs,
            mediaAudioOutputs: preset.mediaAudioOutputs,
            mediaVideoInputs: preset.mediaVideoInputs,
          }
        : {}),
      canvasMode: d.canvasNoise ? "noise" : "real",
      webglMode: d.webglNoise ? "noise" : "real",
      webglMetaMasked: d.deviceSpoofEnabled,
      audioMode: d.audioNoise ? "noise" : "real",
      clientRectMode: d.clientRectNoise ? "noise" : "real",
      mediaDevicesMasked: d.mediaDevicesMasked,
      ...(d.noiseSeed > 0 ? { noiseSeed: d.noiseSeed } : {}),
    };
    const trimmedProxy = d.proxyString.trim();
    const payload: Record<string, any> = {
      name: d.name.trim(),
      groupId: d.groupId || "grp-default",
      browserPath: d.browserPath,
      startupUrl: d.startupUrl.trim(),
      notes: d.notes,
      emulation,
      useDefaultExtensions: d.useDefaultExtensions,
      extensionIds: d.extensionIds,
    };

    if (!trimmedProxy) {
      payload.proxy = { type: "none", host: "", port: 0, username: "", password: "" };
    } else {
      // Preserve existing password if user kept trailing empty password in edit mode
      payload.proxy = trimmedProxy;
      if (d.id && trimmedProxy.endsWith(":")) {
        payload.keepExistingPassword = true;
      }
    }
    return payload;
  };

  return (
    <VStack gap={6}>
      <PageHeader
        title="Trình duyệt & CDP"
        description="Quản lý đa luồng Profiles, Proxy Bridge HTTP/SOCKS5, Sắp xếp cửa sổ và Động cơ Chrome CDP."
        actions={
          <HStack gap={2} wrap="wrap">
            <Badge
              variant={running.length > 0 ? "success" : "neutral"}
              label={`Đang chạy: ${running.length} profile`}
            />
            <Badge
              variant={engine?.cdp?.available ? "success" : "warning"}
              label={`CDP :${engine?.cdp?.port || 9222} ${engine?.cdp?.available ? "Sẵn sàng" : "Chưa mở"}`}
            />
            <Button label="Làm mới" size="sm" variant="secondary" onClick={() => void loadAll()} />
          </HStack>
        }
      />

      <SegmentedControl label="Phân khu trình duyệt" value={section} onChange={setSection}>
        <SegmentedControlItem value="profiles" label={`Quản lý Profiles (${profiles.length})`} />
        <SegmentedControlItem value="extensions" label={`Extensions (${extensions.length})`} />
        <SegmentedControlItem value="engine" label="Động cơ CDP & Chrome máy" />
      </SegmentedControl>

      {section === "profiles" && (
        <VStack gap={4}>
          {/* Toolbar: Groups + Batch Start & Window Arranger */}
          <Grid columns={{ minWidth: 320, max: 2 }} gap={4} align="start">
            <Card padding={4}>
              <VStack gap={3}>
                <Text weight="semibold">Nhóm & Bộ lọc Profiles</Text>
                <HStack gap={2} align="end" wrap="wrap">
                  <Selector
                    label="Lọc theo nhóm"
                    options={groupFilterOptions}
                    value={selectedGroupId}
                    onChange={setSelectedGroupId}
                    width="240px"
                  />
                  <Button label="+ Tạo Profile" variant="primary" size="sm" onClick={openCreateEditor} />
                </HStack>
                <HStack gap={2} align="end" wrap="wrap">
                  <TextInput
                    label="Tạo nhóm mới"
                    placeholder="VD: Facebook Ads, Shopee..."
                    value={newGroupName}
                    onChange={setNewGroupName}
                  />
                  <Button
                    label="Thêm nhóm"
                    size="sm"
                    variant="secondary"
                    isDisabled={!newGroupName.trim()}
                    isLoading={busy === "create-group"}
                    onClick={() =>
                      act(
                        "create-group",
                        async () => {
                          await apiPost("/api/activity/v1/browser-manager/groups", { name: newGroupName.trim() });
                          setNewGroupName("");
                          await loadAll();
                        },
                        "Đã tạo nhóm profile mới.",
                      )
                    }
                  />
                  {selectedGroupId !== "all" && selectedGroupId !== "grp-default" && (
                    <Button
                      label="Xóa nhóm đang chọn"
                      size="sm"
                      variant="destructive"
                      isLoading={busy === "delete-group"}
                      onClick={() =>
                        act(
                          "delete-group",
                          async () => {
                            await apiDelete(`/api/activity/v1/browser-manager/groups/${encodeURIComponent(selectedGroupId)}`);
                            setSelectedGroupId("all");
                            await loadAll();
                          },
                          "Đã xóa nhóm (các profile được chuyển về Mặc định).",
                        )
                      }
                    />
                  )}
                </HStack>
              </VStack>
            </Card>

            <Card padding={4}>
              <VStack gap={3}>
                <Text weight="semibold">Mở hàng loạt & Sắp xếp cửa sổ</Text>
                <HStack gap={2} align="end" wrap="wrap">
                  {displayOptions.length > 0 && (
                    <Selector
                      label="Màn hình hiển thị"
                      options={displayOptions}
                      value={selectedDisplayId}
                      onChange={setSelectedDisplayId}
                      width="240px"
                    />
                  )}
                  <Selector
                    label="Kiểu sắp xếp"
                    options={ARRANGE_MODES}
                    value={arrangeMode}
                    onChange={setArrangeMode}
                    width="210px"
                  />
                </HStack>
                <HStack gap={2} wrap="wrap">
                  <Button
                    label={`Mở đã chọn (${selectedProfileIds.length})`}
                    size="sm"
                    variant="primary"
                    isDisabled={selectedProfileIds.length === 0}
                    isLoading={busy === "start-batch"}
                    onClick={() =>
                      act(
                        "start-batch",
                        async () => {
                          await apiPost("/api/activity/v1/browser-manager/start", {
                            profileIds: selectedProfileIds,
                            autoArrange: true,
                            displayId: Number(selectedDisplayId) || 0,
                            mode: arrangeMode,
                          });
                          await loadAll();
                        },
                        `Đã mở ${selectedProfileIds.length} profile và tự sắp xếp cửa sổ.`,
                      )
                    }
                  />
                  <Button
                    label="Sắp xếp cửa sổ đang chạy"
                    size="sm"
                    variant="secondary"
                    isDisabled={running.length === 0}
                    isLoading={busy === "arrange-windows"}
                    onClick={() =>
                      act(
                        "arrange-windows",
                        async () => {
                          await apiPost("/api/activity/v1/browser-manager/arrange", {
                            mode: arrangeMode,
                            displayId: Number(selectedDisplayId) || 0,
                          });
                        },
                        "Đã sắp xếp lại các cửa sổ trình duyệt đang chạy.",
                      )
                    }
                  />
                  <Button
                    label="Đóng tất cả"
                    size="sm"
                    variant="destructive"
                    isDisabled={running.length === 0}
                    isLoading={busy === "stop-all"}
                    onClick={() =>
                      act(
                        "stop-all",
                        async () => {
                          await apiPost("/api/activity/v1/browser-manager/stop", { all: true });
                          await loadAll();
                        },
                        "Đã đóng toàn bộ cửa sổ profile đang chạy.",
                      )
                    }
                  />
                </HStack>
              </VStack>
            </Card>
          </Grid>

          {/* Profiles List */}
          <Card padding={filteredProfiles.length === 0 ? 4 : 0}>
            {filteredProfiles.length === 0 ? (
              <EmptyState
                title="Chưa có Profile trình duyệt nào"
                description="Bấm '+ Tạo Profile' để tạo hồ sơ Chrome cô lập kèm Proxy Bridge và CDP cổng riêng."
              />
            ) : (
              <List hasDividers edge="bleed">
                {filteredProfiles.map((p) => {
                  const run = runningById.get(p.id);
                  const isChecked = selectedProfileIds.includes(p.id);
                  const groupLabel = p.groupId ? groupNameById.get(p.groupId) || p.groupId : "Không nhóm";
                  return (
                    <ListItem
                      key={p.id}
                      startContent={
                        <CheckboxInput
                          label={`Chọn ${p.name}`}
                          isLabelHidden
                          size="sm"
                          value={isChecked}
                          onChange={(checked) => toggleSelectProfile(p.id, checked)}
                        />
                      }
                      label={
                        <HStack gap={2} align="center" wrap="wrap">
                          <Text weight="semibold">{p.name}</Text>
                          <Badge variant="neutral" label={groupLabel} />
                          {p.emulation.deviceSpoofEnabled && p.emulation.deviceLabel && (
                            <Badge variant="purple" label={p.emulation.deviceLabel} />
                          )}
                          {run ? (
                            <>
                              <Badge variant="success" label={`CDP :${run.debugPort}`} />
                              {run.localProxyPort && (
                                <Badge variant="info" label={`Proxy :${run.localProxyPort}`} />
                              )}
                            </>
                          ) : (
                            <Badge variant="neutral" label="Đã tắt" />
                          )}
                        </HStack>
                      }
                      description={
                        <Text type="supporting">
                          <span className="dash-mono">{p.proxy.summary}</span>
                          {` · TZ: ${p.emulation.timezoneMode === "auto_ip" ? "Auto IP" : p.emulation.timezone}`}
                          {` · Locale: ${p.emulation.locale}`}
                          {p.startupUrl ? ` · ${p.startupUrl}` : ""}
                        </Text>
                      }
                      endContent={
                        <HStack gap={1.5} wrap="wrap">
                          {run ? (
                            <>
                              <Button
                                label="Focus"
                                size="sm"
                                variant="secondary"
                                isLoading={busy === `focus-${p.id}`}
                                onClick={() =>
                                  act(`focus-${p.id}`, async () => {
                                    await apiPost("/api/activity/v1/browser-manager/focus", {
                                      profileId: p.id,
                                      setAsActiveTarget: true,
                                    });
                                    await loadAll();
                                  }, `Đã focus & chọn CDP :${run.debugPort} làm đích AI.`)
                                }
                              />
                              <Button
                                label="Đóng"
                                size="sm"
                                variant="destructive"
                                isLoading={busy === `stop-${p.id}`}
                                onClick={() =>
                                  act(`stop-${p.id}`, async () => {
                                    await apiPost("/api/activity/v1/browser-manager/stop", { profileId: p.id });
                                    await loadAll();
                                  }, `Đã đóng profile ${p.name}.`)
                                }
                              />
                            </>
                          ) : (
                            <Button
                              label="Mở"
                              size="sm"
                              variant="primary"
                              isLoading={busy === `start-${p.id}`}
                              onClick={() =>
                                act(`start-${p.id}`, async () => {
                                  await apiPost("/api/activity/v1/browser-manager/start", {
                                    profileId: p.id,
                                    setAsActiveTarget: true,
                                  });
                                  await loadAll();
                                }, `Đã khởi chạy ${p.name} và gán làm CDP đích cho AI.`)
                              }
                            />
                          )}
                          <Button label="Sửa" size="sm" variant="secondary" onClick={() => openEditEditor(p)} />
                          <Button
                            label="Nhân bản"
                            size="sm"
                            variant="secondary"
                            isLoading={busy === `clone-${p.id}`}
                            onClick={() =>
                              act(`clone-${p.id}`, async () => {
                                await apiPost(`/api/activity/v1/browser-manager/profiles/${encodeURIComponent(p.id)}/clone`);
                                await loadAll();
                              }, `Đã nhân bản ${p.name}.`)
                            }
                          />
                          <Button
                            label="Xóa"
                            size="sm"
                            variant="destructive"
                            isLoading={busy === `del-${p.id}`}
                            onClick={() =>
                              act(`del-${p.id}`, async () => {
                                await apiDelete(`/api/activity/v1/browser-manager/profiles/${encodeURIComponent(p.id)}`);
                                setSelectedProfileIds((prev) => prev.filter((x) => x !== p.id));
                                await loadAll();
                              }, `Đã xóa profile ${p.name}.`)
                            }
                          />
                        </HStack>
                      }
                    />
                  );
                })}
              </List>
            )}
          </Card>

          {/* Detected Browsers Summary */}
          <Card padding={4}>
            <VStack gap={2}>
              <Text weight="semibold">Trình duyệt tự phát hiện trên máy ({browsers.length})</Text>
              {browsers.length === 0 ? (
                <Text type="supporting">Chưa tìm thấy Chrome/Edge/Brave ở đường dẫn mặc định.</Text>
              ) : (
                <HStack gap={2} wrap="wrap">
                  {browsers.map((b) => (
                    <Badge
                      key={b.path}
                      variant={b.isChrome137Plus ? "warning" : "info"}
                      label={`${b.name} ${b.version || ""}${b.isChrome137Plus ? " (Chrome 137+)" : ""}`}
                    />
                  ))}
                </HStack>
              )}
            </VStack>
          </Card>
        </VStack>
      )}

      {section === "extensions" && (
        <VStack gap={4}>
          <Card padding={4}>
            <VStack gap={3}>
              <Text weight="semibold">Nạp Chrome Extension (Thư mục unpacked hoặc file .ZIP)</Text>
              <Text type="supporting">
                Lưu ý: Google Chrome bản ổn định từ 137+ hạn chế cờ --load-extension. Nếu dùng extension, hãy chọn Chrome for Testing, Chromium, Microsoft Edge hoặc Brave trong cấu hình profile.
              </Text>
              <HStack gap={2} align="end" wrap="wrap">
                <TextInput
                  label="Đường dẫn thư mục hoặc file .zip"
                  placeholder="C:\extensions\my-extension hoặc C:\extensions\ext.zip"
                  value={extImportPath}
                  onChange={setExtImportPath}
                  width="380px"
                />
                <Button
                  label="Chọn thư mục..."
                  size="sm"
                  variant="secondary"
                  isLoading={busy === "pick-ext-folder"}
                  onClick={() =>
                    act("pick-ext-folder", async () => {
                      const res = await apiPost<{ path?: string }>("/api/local/system/folder-picker", {});
                      if (res?.path) setExtImportPath(res.path);
                    })
                  }
                />
                <Button
                  label="Nạp Extension"
                  size="sm"
                  variant="primary"
                  isDisabled={!extImportPath.trim()}
                  isLoading={busy === "import-ext"}
                  onClick={() =>
                    act(
                      "import-ext",
                      async () => {
                        await apiPost("/api/activity/v1/browser-manager/extensions/import", {
                          path: extImportPath.trim(),
                        });
                        setExtImportPath("");
                        await loadAll();
                      },
                      "Đã nạp Extension thành công.",
                    )
                  }
                />
              </HStack>
            </VStack>
          </Card>

          <Card padding={extensions.length === 0 ? 4 : 0}>
            {extensions.length === 0 ? (
              <EmptyState
                title="Chưa có Extension nào"
                description="Nạp thư mục extension chứa manifest.json hoặc file .zip ở khung phía trên."
              />
            ) : (
              <List hasDividers edge="bleed">
                {extensions.map((ext) => (
                  <ListItem
                    key={ext.id}
                    label={
                      <HStack gap={2} align="center" wrap="wrap">
                        <Text weight="semibold">{ext.name}</Text>
                        <Badge variant="neutral" label={`v${ext.version}`} />
                        <Badge variant="info" label={`MV${ext.manifestVersion}`} />
                      </HStack>
                    }
                    description={
                      <Text type="supporting">
                        {ext.description ? `${ext.description} · ` : ""}
                        <span className="dash-mono">{ext.path}</span>
                      </Text>
                    }
                    endContent={
                      <HStack gap={3} align="center">
                        <Switch
                          label="Mặc định"
                          size="sm"
                          value={ext.enabledByDefault}
                          onChange={(checked) =>
                            void act(`ext-default-${ext.id}`, async () => {
                              await apiPatch(
                                `/api/activity/v1/browser-manager/extensions/${encodeURIComponent(ext.id)}`,
                                { enabledByDefault: checked },
                              );
                              await loadAll();
                            })
                          }
                        />
                        <Button
                          label="Xóa"
                          size="sm"
                          variant="destructive"
                          isLoading={busy === `ext-del-${ext.id}`}
                          onClick={() =>
                            act(`ext-del-${ext.id}`, async () => {
                              await apiDelete(
                                `/api/activity/v1/browser-manager/extensions/${encodeURIComponent(ext.id)}`,
                              );
                              await loadAll();
                            }, `Đã xóa extension ${ext.name}.`)
                          }
                        />
                      </HStack>
                    }
                  />
                ))}
              </List>
            )}
          </Card>
        </VStack>
      )}

      {section === "engine" && (
        <VStack gap={6}>
          <Banner
            status="info"
            title="Kết nối trực tiếp Chrome mặc định (Chrome 144+, không cần Extension)"
            description={
              <Text type="supporting">
                1) Mở <span className="dash-mono">chrome://inspect/#remote-debugging</span> trên Chrome đang đăng nhập sẵn tài khoản (Facebook, ChatGPT…) → bật <strong>ON</strong> mục <em>Allow remote debugging for this browser</em>. 2) Khi Otter kết nối lần đầu, bấm <strong>Allow</strong> 1 lần duy nhất (Otter tự đọc <span className="dash-mono">DevToolsActivePort</span> và giữ 1 phiên kết nối bền vững).
              </Text>
            }
            endContent={
              <Button
                label="Sao chép link"
                size="sm"
                variant="secondary"
                onClick={() =>
                  void act(
                    "copy-inspect-url",
                    async () => {
                      await navigator.clipboard.writeText("chrome://inspect/#remote-debugging");
                    },
                    "Đã sao chép chrome://inspect/#remote-debugging — hãy dán vào thanh địa chỉ Chrome.",
                  )
                }
              />
            }
          />

          <Grid columns={{ minWidth: 300, max: 2 }} gap={4} align="start">
            <Card padding={4}>
              <VStack gap={3}>
                <Text weight="semibold">Trạng thái kết nối CDP mặc định</Text>
                <List hasDividers edge="bleed">
                  <ListItem
                    label="Chrome CDP"
                    description={<Text type="supporting">{`Cổng ${engine?.cdp?.port || 9222}`}</Text>}
                    endContent={
                      <Badge
                        variant={engine?.cdp?.available ? "success" : "warning"}
                        label={engine?.cdp?.available ? "Sẵn sàng" : "Chưa mở"}
                      />
                    }
                  />
                </List>
                <HStack gap={2} wrap="wrap">
                  <Button
                    label="Khởi chạy Chrome CDP :9222"
                    variant="primary"
                    size="sm"
                    isLoading={busy === "launch-cdp"}
                    onClick={() =>
                      act(
                        "launch-cdp",
                        async () => {
                          await apiPost("/api/chrome/open", {
                            userDataDir: "cdp-profile",
                            extraArgs: ["--remote-debugging-port=9222"],
                            url: "https://chatgpt.com",
                          });
                          setTimeout(() => void loadAll(), 2000);
                        },
                        "Đã yêu cầu khởi chạy Chrome kèm CDP Port 9222.",
                      )
                    }
                  />
                  <Button
                    label="Đo Benchmark tốc độ"
                    variant="secondary"
                    size="sm"
                    isLoading={busy === "bench-engine"}
                    onClick={() =>
                      act("bench-engine", async () => {
                        const data = await apiPost<BrowserEngineInfo>("/api/activity/v1/browser/engine", {
                          benchmark: true,
                        });
                        const b = data?.benchmark;
                        if (b) {
                          const cdpMs = b.cdp && b.cdp.latencyMs >= 0 ? `${b.cdp.latencyMs}ms` : "N/A";
                          setBenchmarkText(
                            `Độ trễ phản hồi CDP: ${cdpMs}${b.recommendation ? ` — ${b.recommendation}` : ""}`,
                          );
                        }
                      })
                    }
                  />
                  <Button
                    label="Đóng Chrome CDP"
                    size="sm"
                    variant="destructive"
                    isLoading={busy === "close-browser"}
                    onClick={() =>
                      act(
                        "close-browser",
                        async () => {
                          await apiPost("/api/activity/v1/browser/close");
                          await loadAll();
                        },
                        "Đã đóng trình duyệt Chrome CDP.",
                      )
                    }
                  />
                </HStack>
                {benchmarkText && (
                  <Text type="supporting">
                    <span className="dash-mono">{benchmarkText}</span>
                  </Text>
                )}
              </VStack>
            </Card>

            <Card padding={4}>
              <VStack gap={3}>
                <Text weight="semibold">Động cơ điều khiển: Chrome CDP</Text>
                <Text type="supporting">
                  Otter điều khiển trình duyệt 100% độc lập qua Chrome DevTools Protocol (CDP), không cần cài đặt tiện ích mở rộng.
                </Text>
                <SegmentedControl label="Chế độ engine" value="cdp" onChange={() => {}}>
                  <SegmentedControlItem value="cdp" label="CDP (Thuần 100%)" />
                </SegmentedControl>

                <Divider />

                <VStack gap={3}>
                  <Text weight="semibold">Tùy chọn Chrome CDP (Environment)</Text>
                  <HStack justify="between" align="center" gap={3}>
                    <VStack gap={0.5}>
                      <Text weight="medium">Chạy ngầm (Headless Mode)</Text>
                      <Text type="supporting">
                        OTTER_CDP_HEADLESS=1 — Không tự bung cửa sổ Chrome lên màn hình khi AI điều khiển.
                      </Text>
                    </VStack>
                    <Switch label="Headless Mode" isLabelHidden value={headless} onChange={setHeadless} />
                  </HStack>

                  <HStack justify="between" align="center" gap={3}>
                    <VStack gap={0.5}>
                      <Text weight="medium">Thanh HUD & Viền xanh</Text>
                      <Text type="supporting">
                        OTTER_CDP_HUD=1 — Hiển thị thanh trạng thái Otter CDP Core và khung viền xanh.
                      </Text>
                    </VStack>
                    <Switch label="Thanh HUD" isLabelHidden value={hud} onChange={setHud} />
                  </HStack>

                  <HStack justify="between" align="center" gap={3}>
                    <VStack gap={0.5}>
                      <Text weight="medium">Tự động tắt khi rảnh rỗi (Auto Close)</Text>
                      <Text type="supporting">
                        OTTER_CDP_AUTO_CLOSE=1 — Tự động đóng Chrome sau 60s không có tác vụ duyệt web nào.
                      </Text>
                    </VStack>
                    <Switch label="Tự động tắt Chrome" isLabelHidden value={autoClose} onChange={setAutoClose} />
                  </HStack>

                  <HStack gap={2} align="center">
                    <Text style={{ minWidth: 120 }}>Cổng CDP Port:</Text>
                    <TextInput
                      label="CDP Port"
                      isLabelHidden
                      value={cdpPort}
                      onChange={setCdpPort}
                      placeholder="9222 (VD GPM: 57326)"
                    />
                  </HStack>

                  <HStack gap={2} align="center">
                    <Text style={{ minWidth: 120 }}>WebSocket CDP:</Text>
                    <TextInput
                      label="WebSocket Endpoint"
                      isLabelHidden
                      value={wsEndpoint}
                      onChange={setWsEndpoint}
                      placeholder="ws://localhost:57326/devtools/browser/..."
                    />
                  </HStack>
                </VStack>

                <HStack>
                  <Button
                    label="Lưu cấu hình CDP & Engine"
                    variant="primary"
                    size="sm"
                    isLoading={busy === "save-engine"}
                    onClick={() =>
                      act(
                        "save-engine",
                        async () => {
                          await apiPost("/api/activity/v1/browser/engine", {
                            mode: engineMode,
                            headless,
                            hud,
                            autoClose,
                            port: Number(cdpPort) || 9222,
                            cdpPort: Number(cdpPort) || 9222,
                            wsEndpoint: wsEndpoint.trim(),
                          });
                          await loadAll();
                        },
                        `Đã lưu cấu hình trình duyệt: Engine ${engineMode.toUpperCase()}, Headless: ${headless ? "Bật" : "Tắt"}, HUD: ${hud ? "Bật" : "Tắt"}, AutoClose: ${autoClose ? "Bật" : "Tắt"}, Port: ${cdpPort}${wsEndpoint ? `, WS: ${wsEndpoint}` : ""}.`,
                      )
                    }
                  />
                </HStack>
              </VStack>
            </Card>
          </Grid>

          <VStack gap={3}>
            <Heading level={2}>Chrome Profiles cục bộ & Trình duyệt tùy chỉnh</Heading>
            <Grid columns={{ minWidth: 320, max: 2 }} gap={4} align="start">
              <Card padding={chromeProfiles.length === 0 ? 4 : 0}>
                {chromeProfiles.length === 0 ? (
                  <EmptyState
                    title="Không thấy Chrome Profile"
                    description="Daemon chưa phát hiện thư mục profile Chrome trên máy này."
                  />
                ) : (
                  <List hasDividers edge="bleed">
                    {chromeProfiles.map((p) => (
                      <ListItem
                        key={p.directory}
                        label={p.name}
                        description={
                          <Text type="supporting">
                            <span className="dash-mono">{p.directory}</span>
                          </Text>
                        }
                        endContent={
                          <Button
                            label="Mở ChatGPT"
                            size="sm"
                            variant="secondary"
                            isLoading={busy === `chrome-${p.directory}`}
                            onClick={() =>
                              act(
                                `chrome-${p.directory}`,
                                async () => {
                                  await apiPost("/api/chrome/open", {
                                    profile: p.directory,
                                    url: "https://chatgpt.com",
                                  });
                                },
                                `Đã mở profile ${p.name}.`,
                              )
                            }
                          />
                        }
                      />
                    ))}
                  </List>
                )}
              </Card>

              <Card padding={4}>
                <VStack gap={3}>
                  <Text weight="semibold">Mở trình duyệt theo đường dẫn riêng</Text>
                  <TextInput
                    label="Đường dẫn file thực thi trình duyệt"
                    placeholder="C:\Program Files\BraveSoftware\...\brave.exe"
                    value={customBrowserPath}
                    onChange={setCustomBrowserPath}
                  />
                  <TextInput
                    label="Tên profile (tùy chọn)"
                    placeholder="Default"
                    value={customProfile}
                    onChange={setCustomProfile}
                  />
                  <TextInput label="URL mở sẵn" value={customUrl} onChange={setCustomUrl} />
                  <HStack>
                    <Button
                      label="Mở trình duyệt"
                      variant="secondary"
                      size="sm"
                      isDisabled={!customBrowserPath.trim()}
                      isLoading={busy === "open-custom-browser"}
                      onClick={() =>
                        act(
                          "open-custom-browser",
                          async () => {
                            await apiPost("/api/chrome/open", {
                              browserPath: customBrowserPath.trim(),
                              profile: customProfile.trim() || undefined,
                              url: customUrl.trim() || "https://chatgpt.com",
                            });
                          },
                          "Đã mở trình duyệt tùy chỉnh.",
                        )
                      }
                    />
                  </HStack>
                </VStack>
              </Card>
            </Grid>
          </VStack>
        </VStack>
      )}

      {/* Profile Create / Edit Dialog */}
      <Dialog isOpen={editorOpen} onOpenChange={setEditorOpen} width={640} purpose="form">
        <DialogHeader
          title={draft.id ? "Chỉnh sửa Browser Profile" : "Tạo Browser Profile mới"}
          onOpenChange={setEditorOpen}
        />
        <VStack gap={3}>
          <Grid columns={{ minWidth: 220, max: 2 }} gap={3}>
            <TextInput
              label="Tên Profile"
              placeholder="VD: Facebook Clone 01"
              value={draft.name}
              onChange={(v) => setDraft((d) => ({ ...d, name: v }))}
            />
            <Selector
              label="Nhóm"
              options={groups.map((g) => ({ value: g.id, label: g.name }))}
              value={draft.groupId}
              onChange={(v) => setDraft((d) => ({ ...d, groupId: v }))}
              width="100%"
            />
          </Grid>

          <Selector
            label="Trình duyệt sử dụng"
            options={browserOptions}
            value={draft.browserPath}
            onChange={(v) => setDraft((d) => ({ ...d, browserPath: v }))}
            width="100%"
          />

          <TextInput
            label="Startup URL (tùy chọn)"
            placeholder="https://chatgpt.com"
            value={draft.startupUrl}
            onChange={(v) => setDraft((d) => ({ ...d, startupUrl: v }))}
          />

          <HStack gap={2} align="end" wrap="wrap">
            <TextInput
              label="Proxy (HTTP / HTTPS / SOCKS5)"
              placeholder="socks5://user:pass@1.2.3.4:1080 hoặc ip:port:user:pass"
              value={draft.proxyString}
              onChange={(v) => setDraft((d) => ({ ...d, proxyString: v }))}
              width="440px"
            />
            <Button
              label="Kiểm tra Proxy"
              size="sm"
              variant="secondary"
              isLoading={busy === "check-proxy"}
              onClick={() =>
                act("check-proxy", async () => {
                  const res = await apiPost<ProxyCheckResult>("/api/activity/v1/browser-manager/proxy/check", {
                    raw: draft.proxyString.trim() || "direct",
                  });
                  setProxyCheck(res);
                  if (res.ok && res.timezone && draft.timezoneMode === "auto_ip") {
                    setDraft((d) => ({ ...d, timezone: res.timezone || d.timezone }));
                  }
                })
              }
            />
          </HStack>

          {proxyCheck && (
            <Banner
              status={proxyCheck.ok ? "success" : "error"}
              title={proxyCheck.ok ? `Proxy hoạt động (${proxyCheck.latencyMs}ms)` : "Kiểm tra Proxy thất bại"}
              description={
                proxyCheck.ok
                  ? `IP: ${proxyCheck.ip} · ${proxyCheck.city || ""}, ${proxyCheck.country || ""} · TZ: ${proxyCheck.timezone || "N/A"}`
                  : proxyCheck.error || "Không kết nối được"
              }
            />
          )}

          <Divider />

          <Text weight="semibold">Thiết bị ảo & Tách mã máy (GPMLogin-style)</Text>
          <HStack justify="between" align="center" gap={3}>
            <VStack gap={0.5}>
              <Text weight="medium">Bật tách mã máy theo Thiết bị ảo</Text>
              <Text type="supporting">
                Mỗi profile giả lập đồng bộ phần cứng riêng (GPU, CPU, RAM, Screen, Canvas/WebGL/Audio seed) tránh trùng máy.
              </Text>
            </VStack>
            <Switch
              label="Tách mã máy"
              isLabelHidden
              value={draft.deviceSpoofEnabled}
              onChange={(checked) => setDraft((d) => ({ ...d, deviceSpoofEnabled: checked }))}
            />
          </HStack>

          {draft.deviceSpoofEnabled && (
            <VStack gap={2}>
              <HStack gap={2} align="end" wrap="wrap">
                <Selector
                  label="Chọn Thiết bị ảo (24 mẫu Windows / macOS / Linux / Android)"
                  options={devices.map((dev) => ({ value: dev.id, label: dev.label }))}
                  value={draft.devicePresetId}
                  onChange={(v) => setDraft((d) => ({ ...d, devicePresetId: v }))}
                  width="460px"
                />
                <Button
                  label="Random máy khác"
                  size="sm"
                  variant="secondary"
                  isLoading={busy === "random-device"}
                  onClick={() =>
                    act("random-device", async () => {
                      const res = await apiPost<{
                        preset?: VirtualDevicePresetItem;
                        emulation?: BrowserEmulationItem;
                      }>("/api/activity/v1/browser-manager/devices/random", {});
                      if (res?.preset) {
                        setDraft((d) => ({
                          ...d,
                          devicePresetId: res.preset!.id,
                          noiseSeed: res.emulation?.noiseSeed || d.noiseSeed,
                        }));
                      }
                    })
                  }
                />
              </HStack>

              {selectedDevicePreset && (
                <Card padding={3}>
                  <VStack gap={1}>
                    <Text type="supporting">
                      <strong>{selectedDevicePreset.osLabel}</strong> · {selectedDevicePreset.hardwareConcurrency} cores ·{" "}
                      {selectedDevicePreset.deviceMemory} GB RAM · {selectedDevicePreset.screenWidth}×
                      {selectedDevicePreset.screenHeight}@{selectedDevicePreset.devicePixelRatio}x
                      {draft.noiseSeed ? ` · Seed #${draft.noiseSeed}` : ""}
                    </Text>
                    <Text type="supporting">
                      <span className="dash-mono">{selectedDevicePreset.webglRenderer}</span>
                    </Text>
                  </VStack>
                </Card>
              )}

              <HStack gap={3} wrap="wrap">
                <CheckboxInput
                  label="Canvas Noise"
                  size="sm"
                  value={draft.canvasNoise}
                  onChange={(c) => setDraft((d) => ({ ...d, canvasNoise: c }))}
                />
                <CheckboxInput
                  label="WebGL Noise"
                  size="sm"
                  value={draft.webglNoise}
                  onChange={(c) => setDraft((d) => ({ ...d, webglNoise: c }))}
                />
                <CheckboxInput
                  label="Audio Noise"
                  size="sm"
                  value={draft.audioNoise}
                  onChange={(c) => setDraft((d) => ({ ...d, audioNoise: c }))}
                />
                <CheckboxInput
                  label="ClientRects Noise"
                  size="sm"
                  value={draft.clientRectNoise}
                  onChange={(c) => setDraft((d) => ({ ...d, clientRectNoise: c }))}
                />
                <CheckboxInput
                  label="Media Devices"
                  size="sm"
                  value={draft.mediaDevicesMasked}
                  onChange={(c) => setDraft((d) => ({ ...d, mediaDevicesMasked: c }))}
                />
              </HStack>
            </VStack>
          )}

          <Divider />

          <Text weight="semibold">CDP Emulation (Môi trường Proxy sạch)</Text>
          <Grid columns={{ minWidth: 220, max: 2 }} gap={3}>
            <Selector
              label="Múi giờ (Timezone)"
              options={[
                { value: "auto_ip", label: "Tự động khớp theo IP Proxy" },
                { value: "custom", label: "Chọn cố định thủ công" },
              ]}
              value={draft.timezoneMode}
              onChange={(v) => setDraft((d) => ({ ...d, timezoneMode: v === "custom" ? "custom" : "auto_ip" }))}
              width="100%"
            />
            <Selector
              label="Timezone dự phòng / cố định"
              options={TIMEZONE_OPTIONS}
              value={draft.timezone}
              onChange={(v) => setDraft((d) => ({ ...d, timezone: v }))}
              width="100%"
            />
            <Selector
              label="Ngôn ngữ (Locale)"
              options={LOCALE_OPTIONS}
              value={draft.locale}
              onChange={(v) => setDraft((d) => ({ ...d, locale: v }))}
              width="100%"
            />
            <Selector
              label="Chính sách WebRTC"
              options={[
                { value: "disable_non_proxied_udp", label: "Chặn rò IP thật (Disable non-proxied UDP)" },
                { value: "disabled", label: "Tắt hẳn WebRTC (Disabled)" },
                { value: "default", label: "Mặc định trình duyệt" },
              ]}
              value={draft.webrtcMode}
              onChange={(v) =>
                setDraft((d) => ({
                  ...d,
                  webrtcMode: v === "default" ? "default" : v === "disabled" ? "disabled" : "disable_non_proxied_udp",
                }))
              }
              width="100%"
            />
          </Grid>

          <HStack justify="between" align="center" gap={3}>
            <Text weight="medium">Giả lập Geolocation tùy chỉnh</Text>
            <Switch
              label="Custom Geolocation"
              isLabelHidden
              value={draft.geolocationMode === "custom"}
              onChange={(checked) => setDraft((d) => ({ ...d, geolocationMode: checked ? "custom" : "off" }))}
            />
          </HStack>

          {draft.geolocationMode === "custom" && (
            <Grid columns={{ minWidth: 160, max: 2 }} gap={3}>
              <TextInput
                label="Vĩ độ (Latitude)"
                placeholder="10.7769"
                value={draft.latitude}
                onChange={(v) => setDraft((d) => ({ ...d, latitude: v }))}
              />
              <TextInput
                label="Kinh độ (Longitude)"
                placeholder="106.7009"
                value={draft.longitude}
                onChange={(v) => setDraft((d) => ({ ...d, longitude: v }))}
              />
            </Grid>
          )}

          <HStack justify="between" align="center" gap={3}>
            <Text weight="medium">Tự động nạp các Extension mặc định</Text>
            <Switch
              label="Use Default Extensions"
              isLabelHidden
              value={draft.useDefaultExtensions}
              onChange={(checked) => setDraft((d) => ({ ...d, useDefaultExtensions: checked }))}
            />
          </HStack>

          {extensions.length > 0 && (
            <VStack gap={1.5}>
              <Text type="supporting">Chọn thêm Extension riêng cho profile này:</Text>
              <HStack gap={3} wrap="wrap">
                {extensions.map((ext) => {
                  const checked = draft.extensionIds.includes(ext.id);
                  return (
                    <CheckboxInput
                      key={ext.id}
                      label={ext.name}
                      size="sm"
                      value={checked}
                      onChange={(c) =>
                        setDraft((d) => ({
                          ...d,
                          extensionIds: c
                            ? [...d.extensionIds, ext.id]
                            : d.extensionIds.filter((x) => x !== ext.id),
                        }))
                      }
                    />
                  );
                })}
              </HStack>
            </VStack>
          )}

          <TextArea
            label="Ghi chú"
            placeholder="Ghi chú tài khoản, mục đích sử dụng..."
            value={draft.notes}
            onChange={(v) => setDraft((d) => ({ ...d, notes: v }))}
          />

          <HStack justify="end" gap={2}>
            <Button label="Hủy" size="sm" variant="secondary" onClick={() => setEditorOpen(false)} />
            <Button
              label={draft.id ? "Lưu thay đổi" : "Tạo Profile"}
              size="sm"
              variant="primary"
              isDisabled={!draft.name.trim()}
              isLoading={busy === "save-profile"}
              onClick={() =>
                act(
                  "save-profile",
                  async () => {
                    const payload = buildProfilePayload(draft);
                    if (draft.id) {
                      await apiPatch(
                        `/api/activity/v1/browser-manager/profiles/${encodeURIComponent(draft.id)}`,
                        payload,
                      );
                    } else {
                      await apiPost("/api/activity/v1/browser-manager/profiles", payload);
                    }
                    setEditorOpen(false);
                    await loadAll();
                  },
                  draft.id ? "Đã cập nhật profile." : "Đã tạo profile mới.",
                )
              }
            />
          </HStack>
        </VStack>
      </Dialog>
    </VStack>
  );
}
