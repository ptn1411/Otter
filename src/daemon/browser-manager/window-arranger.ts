import { spawnSync } from "node:child_process";
import type { ArrangeWindowsOptions, DisplayInfo, WindowRect, WorkArea } from "./types";

/**
 * Pure geometry calculator for arranging N browser windows on a display workArea.
 * Supports:
 * - 'auto': optimal grid (e.g. 2->2x1, 3-4->2x2, 5-6->3x2, 7-9->3x3, etc.)
 * - 'grid': explicit cols/rows
 * - 'cascade': diagonally staggered overlapping windows
 */
export function computeWindowLayout(
  count: number,
  workArea: WorkArea,
  options: Pick<ArrangeWindowsOptions, "mode" | "cols" | "rows" | "gap" | "padding">,
): WindowRect[] {
  if (count <= 0) return [];

  const gap = Math.max(0, options.gap ?? 8);
  const padding = Math.max(0, options.padding ?? 8);
  const usableW = Math.max(400, workArea.width - padding * 2);
  const usableH = Math.max(300, workArea.height - padding * 2);
  const baseX = workArea.x + padding;
  const baseY = workArea.y + padding;

  if (options.mode === "cascade") {
    const winW = Math.max(480, Math.floor(usableW * 0.68));
    const winH = Math.max(360, Math.floor(usableH * 0.74));
    const stepX = 38;
    const stepY = 34;
    const maxStepsX = Math.max(1, Math.floor((usableW - winW) / stepX) + 1);
    const maxStepsY = Math.max(1, Math.floor((usableH - winH) / stepY) + 1);
    const maxPerBatch = Math.max(1, Math.min(maxStepsX, maxStepsY));
    const rects: WindowRect[] = [];
    for (let i = 0; i < count; i++) {
      const idx = i % maxPerBatch;
      const batchShift = Math.floor(i / maxPerBatch) * 24;
      rects.push({
        left: baseX + idx * stepX + batchShift,
        top: baseY + idx * stepY,
        width: winW,
        height: winH,
      });
    }
    return rects;
  }

  let cols: number;
  let rows: number;
  if (options.mode === "grid" && options.cols && options.cols > 0) {
    cols = Math.min(options.cols, Math.max(1, count));
    rows = options.rows && options.rows > 0 ? options.rows : Math.ceil(count / cols);
  } else {
    if (count === 1) {
      cols = 1;
      rows = 1;
    } else if (count === 2) {
      cols = 2;
      rows = 1;
    } else if (count <= 4) {
      cols = 2;
      rows = 2;
    } else if (count <= 6) {
      cols = 3;
      rows = 2;
    } else {
      cols = Math.ceil(Math.sqrt(count));
      rows = Math.ceil(count / cols);
    }
  }

  const cellW = Math.max(320, Math.floor((usableW - gap * (cols - 1)) / cols));
  const cellH = Math.max(240, Math.floor((usableH - gap * (rows - 1)) / rows));
  const rects: WindowRect[] = [];
  const slotsPerPage = cols * rows;

  for (let i = 0; i < count; i++) {
    const slot = i % slotsPerPage;
    const pageOffset = Math.floor(i / slotsPerPage) * 20;
    const r = Math.floor(slot / cols);
    const c = slot % cols;
    rects.push({
      left: baseX + c * (cellW + gap) + pageOffset,
      top: baseY + r * (cellH + gap) + pageOffset,
      width: cellW,
      height: cellH,
    });
  }

  return rects;
}

const DEFAULT_DISPLAYS: DisplayInfo[] = [
  {
    id: 0,
    label: "Màn hình chính (Mặc định)",
    isPrimary: true,
    workArea: { x: 0, y: 0, width: 1920, height: 1040 },
  },
];

export function getDisplays(): DisplayInfo[] {
  if (process.platform === "win32") {
    try {
      const psScript = [
        "Add-Type -AssemblyName System.Windows.Forms;",
        "$idx = 0;",
        "$screens = @([System.Windows.Forms.Screen]::AllScreens | ForEach-Object {",
        "  $w = $_.WorkingArea;",
        "  [PSCustomObject]@{ id = $idx; primary = [bool]$_.Primary; x = $w.X; y = $w.Y; width = $w.Width; height = $w.Height; device = $_.DeviceName };",
        "  $idx++;",
        "});",
        "$screens | ConvertTo-Json -Compress",
      ].join(" ");
      const res = spawnSync(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-Command", psScript],
        { encoding: "utf8", timeout: 3000 },
      );
      if (res.status === 0 && res.stdout?.trim()) {
        const parsed = JSON.parse(res.stdout.trim());
        const arr = Array.isArray(parsed) ? parsed : [parsed];
        const displays: DisplayInfo[] = arr
          .filter((s: any) => s && Number.isFinite(Number(s.width)) && Number.isFinite(Number(s.height)))
          .map((s: any, i: number) => ({
            id: Number(s.id ?? i),
            label: `Màn hình ${i + 1}${s.primary ? " (Chính)" : ""} — ${s.width}×${s.height}`,
            isPrimary: Boolean(s.primary),
            workArea: {
              x: Number(s.x ?? 0),
              y: Number(s.y ?? 0),
              width: Number(s.width ?? 1920),
              height: Number(s.height ?? 1040),
            },
          }));
        if (displays.length > 0) return displays;
      }
    } catch {}
  }

  return DEFAULT_DISPLAYS;
}

export function resolveWorkArea(displayId?: number): WorkArea {
  const displays = getDisplays();
  if (displayId !== undefined) {
    const found = displays.find((d) => d.id === displayId);
    if (found) return found.workArea;
  }
  const primary = displays.find((d) => d.isPrimary) ?? displays[0]!;
  return primary.workArea;
}
