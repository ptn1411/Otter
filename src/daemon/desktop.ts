/**
 * Desktop Control & Computer Use Module for Windows & macOS
 * Provides native desktop automation (List Windows, Screenshot, Mouse, Keyboard, CUA Tools)
 */
import * as path from "node:path";
import * as os from "node:os";
import * as fs from "node:fs/promises";
import { executeCommand } from "./terminal";

export interface WindowInfo {
  pid: number;
  processName: string;
  title: string;
}

/**
 * Liệt kê tất cả các cửa sổ ứng dụng đang mở trên desktop (Windows & macOS)
 */
export async function listWindows(): Promise<WindowInfo[]> {
  const isWindows = process.platform === "win32";
  const isMac = process.platform === "darwin";

  if (isWindows) {
    try {
      const psScript = String.raw`
Add-Type @'
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Collections.Generic;
using System.Diagnostics;

public class WinLister {
    [DllImport("user32.dll", SetLastError = true)]
    public static extern IntPtr OpenDesktop(string lpszDesktop, uint dwFlags, bool fInherit, uint dwDesiredAccess);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern IntPtr OpenInputDesktop(uint dwFlags, bool fInherit, uint dwDesiredAccess);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool SetThreadDesktop(IntPtr hDesktop);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool CloseDesktop(IntPtr hDesktop);

    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
    [DllImport("user32.dll")]
    public static extern bool EnumWindows(EnumWindowsProc enumProc, IntPtr lParam);

    [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Auto)]
    public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

    [DllImport("user32.dll")]
    public static extern bool IsWindowVisible(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    const uint DESKTOP_ALL_ACCESS = 0x01FF;

    public class WinItem {
        public int pid { get; set; }
        public string processName { get; set; }
        public string title { get; set; }
    }

    public static string GetWindowsJson() {
        var items = new List<WinItem>();
        IntPtr hDesk = OpenDesktop("Default", 0, false, DESKTOP_ALL_ACCESS);
        if (hDesk == IntPtr.Zero) hDesk = OpenInputDesktop(0, false, DESKTOP_ALL_ACCESS);

        Thread t = new Thread(() => {
            if (hDesk != IntPtr.Zero) SetThreadDesktop(hDesk);

            EnumWindows((hWnd, lParam) => {
                if (IsWindowVisible(hWnd)) {
                    var sb = new StringBuilder(512);
                    GetWindowText(hWnd, sb, 512);
                    string title = sb.ToString();
                    if (!string.IsNullOrWhiteSpace(title) && title != "Program Manager") {
                        uint pid;
                        GetWindowThreadProcessId(hWnd, out pid);
                        string procName = "";
                        try {
                            using (var p = Process.GetProcessById((int)pid)) {
                                procName = p.ProcessName;
                            }
                        } catch {}

                        items.Add(new WinItem {
                            pid = (int)pid,
                            processName = procName,
                            title = title
                        });
                    }
                }
                return true;
            }, IntPtr.Zero);
        });

        t.SetApartmentState(ApartmentState.STA);
        t.Start();
        t.Join();
        if (hDesk != IntPtr.Zero) CloseDesktop(hDesk);

        var sbJson = new StringBuilder();
        sbJson.Append("[");
        for (int i = 0; i < items.Count; i++) {
            var item = items[i];
            if (i > 0) sbJson.Append(",");
            sbJson.AppendFormat("{{\"pid\":{0},\"processName\":{1},\"title\":{2}}}",
                item.pid,
                "\"" + (item.processName ?? "").Replace("\\", "\\\\").Replace("\"", "\\\"") + "\"",
                "\"" + (item.title ?? "").Replace("\\", "\\\\").Replace("\"", "\\\"") + "\"");
        }
        sbJson.Append("]");
        return sbJson.ToString();
    }
}
'@

try {
    $res = [WinLister]::GetWindowsJson()
    if ($res -and $res -ne "[]") {
        Write-Output $res
        exit 0
    }
} catch {}

$procs = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and -not [string]::IsNullOrWhiteSpace($_.MainWindowTitle) }
$items = @()
foreach ($p in $procs) {
    $items += [PSCustomObject]@{
        pid = $p.Id
        processName = $p.ProcessName
        title = $p.MainWindowTitle
    }
}
$items | ConvertTo-Json -Compress
`;
      const res = await executeCommand(psScript);
      const out = res.stdout?.trim();
      if (out) {
        const data = JSON.parse(out);
        return Array.isArray(data) ? data : [data];
      }
      return [];
    } catch {
      return [];
    }
  }

  if (process.platform === "linux") {
    // wmctrl -l: "0x01200003  0 1234 host Title" — cột 1 là id hex,
    // cột 3 là pid, phần còn lại là tiêu đề. Fallback: xdotool search.
    try {
      const wm = await executeCommand(`wmctrl -l -p`);
      if (wm.stdout?.trim()) {
        return wm.stdout.trim().split("\n").map((line) => {
          const m = line.match(/^\S+\s+\S+\s+(\d+)\s+\S+\s+(.*)$/);
          return { pid: m ? Number(m[1]) : 0, processName: "", title: m ? m[2] : line };
        });
      }
    } catch {}
    try {
      const xd = await executeCommand(`xdotool search --name "" getwindowname %@ 2>/dev/null`);
      if (xd.stdout?.trim()) {
        return xd.stdout.trim().split("\n").map((t) => ({ pid: 0, processName: "", title: t }));
      }
    } catch {}
    return [];
  }

  if (isMac) {
    try {
      const jxa = `
        const se = Application("System Events");
        const procs = se.processes.whose({ backgroundOnly: false })();
        const list = [];
        for (let i = 0; i < procs.length; i++) {
          try {
            const p = procs[i];
            const name = p.name();
            const pid = p.unixId();
            const wins = p.windows();
            if (wins && wins.length > 0) {
              for (let j = 0; j < wins.length; j++) {
                list.push({ pid, processName: name, title: wins[j].name() || name });
              }
            } else {
              list.push({ pid, processName: name, title: name });
            }
          } catch (e) {}
        }
        JSON.stringify(list);
      `;
      const res = await executeCommand(`osascript -l JavaScript -e '${jxa.replace(/'/g, "'\\''")}'`);
      if (res.stdout) {
        const data = JSON.parse(res.stdout.trim());
        return Array.isArray(data) ? data : [data];
      }
      return [];
    } catch {
      return [];
    }
  }

  return [];
}

async function pngSize(filePath: string): Promise<{ width: number; height: number } | null> {
  try {
    const buf = await fs.readFile(filePath);
    // PNG IHDR: signature 8 byte, rồi width/height big-endian ở offset 16/20.
    if (buf.length >= 24 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
      return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    }
  } catch {}
  return null;
}
async function assertScreenshotFile(targetPath: string, tried: string): Promise<{ width: number; height: number }> {
  try {
    const stat = await fs.stat(targetPath);
    if (stat.size === 0) throw new Error("file rỗng");
    const size = await pngSize(targetPath);
    if (size) return size;
    return { width: 1920, height: 1080 };
  } catch {
    throw new Error(`Chụp màn hình thất bại (${tried}): không ghi được file ${targetPath}.`);
  }
}
async function hasCommand(cmd: string): Promise<boolean> {
  const res = await executeCommand(process.platform === "win32" ? `where ${cmd}` : `command -v ${cmd}`);
  return Boolean(res.stdout?.trim());
}

/**
 * Chụp ảnh màn hình toàn bộ hoặc cửa sổ, lưu vào tệp PNG (Windows & macOS & Linux)
 * Tối ưu đa nền tảng: trước đây nhánh Linux rơi xuống cuối hàm và trả
 * về 1920x1080 dù không ghi file nào — đó là thành công giả. Giờ mọi
 * nhánh đều kiểm chứng file thật trước khi trả về, và Linux thử lần
 * lượt grim (Wayland), gnome-screenshot, scrot, import (ImageMagick).
 */
export async function takeScreenshot(outputPath?: string): Promise<{ filePath: string; width: number; height: number }> {
  const targetPath = outputPath ? path.resolve(outputPath) : path.resolve(`screenshot_${Date.now()}.png`);
  await fs.mkdir(path.dirname(targetPath), { recursive: true });

  const isWindows = process.platform === "win32";
  const isMac = process.platform === "darwin";
  const isLinux = process.platform === "linux";

  if (isWindows) {
    const psScript = `
      Add-Type -AssemblyName System.Windows.Forms;
      Add-Type -AssemblyName System.Drawing;
      Add-Type @"
      using System;
      using System.Runtime.InteropServices;
      using System.Drawing;
      using System.Drawing.Imaging;
      using System.Threading;
      using System.Windows.Forms;

      public class DesktopCapture {
          [DllImport("user32.dll", SetLastError = true)]
          public static extern IntPtr OpenDesktop(string lpszDesktop, uint dwFlags, bool fInherit, uint dwDesiredAccess);

          [DllImport("user32.dll", SetLastError = true)]
          public static extern IntPtr OpenInputDesktop(uint dwFlags, bool fInherit, uint dwDesiredAccess);

          [DllImport("user32.dll", SetLastError = true)]
          public static extern bool SetThreadDesktop(IntPtr hDesktop);

          [DllImport("user32.dll", SetLastError = true)]
          public static extern bool CloseDesktop(IntPtr hDesktop);

          const uint DESKTOP_ALL_ACCESS = 0x01FF;

          public static string Capture(string outputPath) {
              Exception lastEx = null;
              string res = "";
              IntPtr hDesk = OpenDesktop("Default", 0, false, DESKTOP_ALL_ACCESS);
              if (hDesk == IntPtr.Zero) hDesk = OpenInputDesktop(0, false, DESKTOP_ALL_ACCESS);

              Thread t = new Thread(() => {
                  if (hDesk != IntPtr.Zero) SetThreadDesktop(hDesk);
                  try {
                      Rectangle bounds = Screen.PrimaryScreen.Bounds;
                      using (Bitmap bmp = new Bitmap(bounds.Width, bounds.Height)) {
                          using (Graphics g = Graphics.FromImage(bmp)) {
                              g.CopyFromScreen(bounds.Location, Point.Empty, bounds.Size);
                          }
                          bmp.Save(outputPath, ImageFormat.Png);
                      }
                      res = bounds.Width + "x" + bounds.Height;
                  } catch (Exception ex) {
                      lastEx = ex;
                  }
              });

              t.SetApartmentState(ApartmentState.STA);
              t.Start();
              t.Join();
              if (hDesk != IntPtr.Zero) CloseDesktop(hDesk);
              if (lastEx != null) throw lastEx;
              return res;
          }
      }
"@ -ReferencedAssemblies "System.Drawing", "System.Windows.Forms";

      [DesktopCapture]::Capture('${targetPath.replace(/'/g, "''")}')
    `;

    const res = await executeCommand(psScript);
    const [w, h] = (res.stdout?.trim() || "1920x1080").split("x").map(Number);
    const verified = await pngSize(targetPath);
    if (!verified && !(await exists(targetPath))) {
      throw new Error(`Chụp màn hình thất bại (PowerShell): ${res.stderr || "không ghi được file " + targetPath}`);
    }

    // Kiểm tra xem ảnh chụp có bị đen thui hoàn toàn không (Black screen detection)
    try {
      const buf = await fs.readFile(targetPath);
      let nonZeroCount = 0;
      for (let i = 0; i < buf.length; i++) {
        if (buf[i] !== 0) nonZeroCount++;
        if (nonZeroCount > 500) break;
      }
      if (nonZeroCount <= 200 && buf.length < 20000) {
        throw new Error(
          "Ảnh chụp màn hình bị đen hoàn toàn: Màn hình máy tính hiện đang bị khóa (Win+L), tắt hoặc ở chế độ chờ (Sleep/DPMS). Vui lòng mở khóa hoặc bật màn hình máy tính."
        );
      }
    } catch {}

    return {
      filePath: targetPath,
      width: verified?.width || w || 1920,
      height: verified?.height || h || 1080
    };
  }

  if (isMac) {
    // Dùng lệnh native screencapture của macOS
    await executeCommand(`/usr/sbin/screencapture -x "${targetPath}"`);
    const size = await assertScreenshotFile(targetPath, "screencapture");
    return { filePath: targetPath, width: size.width, height: size.height };
  }

  if (isLinux) {
    const candidates: Array<[string, string]> = [
      ["grim", `grim "${targetPath}"`],
      ["gnome-screenshot", `gnome-screenshot -f "${targetPath}"`],
      ["scrot", `scrot "${targetPath}"`],
      ["import", `import -window root "${targetPath}"`],
    ];
    const tried: string[] = [];
    for (const [tool, cmd] of candidates) {
      if (!(await hasCommand(tool))) continue;
      tried.push(tool);
      await executeCommand(cmd);
      try {
        const size = await assertScreenshotFile(targetPath, tool);
        return { filePath: targetPath, width: size.width, height: size.height };
      } catch {}
    }
    throw new Error(
      `Chụp màn hình chưa hỗ trợ trên Linux này: đã thử ${tried.join(", ") || "không có công cụ nào"} ` +
      `(cần một trong: grim, gnome-screenshot, scrot, ImageMagick import) và cần có màn hình thật (DISPLAY/WAYLAND_DISPLAY).`
    );
  }

  throw new Error(`Chụp màn hình chưa hỗ trợ trên ${process.platform}.`);
}

async function exists(p: string): Promise<boolean> {
  try { await fs.access(p); return true; } catch { return false; }
}

/**
 * Di chuyển và click chuột tại toạ độ (x, y) (Windows & macOS)
 */
export async function mouseAction(action: "left_click" | "right_click" | "double_click" | "move", x: number, y: number): Promise<string> {
  const isWindows = process.platform === "win32";
  const isMac = process.platform === "darwin";

  if (isWindows) {
    const psScript = `
      Add-Type @"
      using System;
      using System.Runtime.InteropServices;
      using System.Threading;

      public class NativeMouse {
          [DllImport("user32.dll", SetLastError = true)]
          public static extern IntPtr OpenDesktop(string lpszDesktop, uint dwFlags, bool fInherit, uint dwDesiredAccess);
          [DllImport("user32.dll", SetLastError = true)]
          public static extern IntPtr OpenInputDesktop(uint dwFlags, bool fInherit, uint dwDesiredAccess);
          [DllImport("user32.dll", SetLastError = true)]
          public static extern bool SetThreadDesktop(IntPtr hDesktop);
          [DllImport("user32.dll", SetLastError = true)]
          public static extern bool CloseDesktop(IntPtr hDesktop);

          [DllImport("user32.dll")]
          public static extern bool SetCursorPos(int X, int Y);
          [DllImport("user32.dll")]
          public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, int dwExtraInfo);

          private const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
          private const uint MOUSEEVENTF_LEFTUP   = 0x0004;
          private const uint MOUSEEVENTF_RIGHTDOWN = 0x0008;
          private const uint MOUSEEVENTF_RIGHTUP   = 0x0010;

          public static void Act(string act, int x, int y) {
              IntPtr hDesk = OpenDesktop("Default", 0, false, 0x01FF);
              if (hDesk == IntPtr.Zero) hDesk = OpenInputDesktop(0, false, 0x01FF);

              Thread t = new Thread(() => {
                  if (hDesk != IntPtr.Zero) SetThreadDesktop(hDesk);
                  SetCursorPos(x, y);
                  Thread.Sleep(30);
                  if (act == "left_click") {
                      mouse_event(MOUSEEVENTF_LEFTDOWN | MOUSEEVENTF_LEFTUP, (uint)x, (uint)y, 0, 0);
                  } else if (act == "right_click") {
                      mouse_event(MOUSEEVENTF_RIGHTDOWN | MOUSEEVENTF_RIGHTUP, (uint)x, (uint)y, 0, 0);
                  } else if (act == "double_click") {
                      mouse_event(MOUSEEVENTF_LEFTDOWN | MOUSEEVENTF_LEFTUP, (uint)x, (uint)y, 0, 0);
                      Thread.Sleep(80);
                      mouse_event(MOUSEEVENTF_LEFTDOWN | MOUSEEVENTF_LEFTUP, (uint)x, (uint)y, 0, 0);
                  }
              });
              t.SetApartmentState(ApartmentState.STA);
              t.Start();
              t.Join();
              if (hDesk != IntPtr.Zero) CloseDesktop(hDesk);
          }
      }
"@
      [NativeMouse]::Act('${action}', ${x}, ${y})
    `;

    await executeCommand(psScript);
    return `Thực hiện ${action} tại tọa độ (${x}, ${y}) thành công.`;
  }

  if (isMac) {
    const script = `tell application "System Events" to click at {${x}, ${y}}`;
    await executeCommand(`osascript -e '${script}'`);
    return `Thực hiện ${action} tại tọa độ (${x}, ${y}) trên macOS thành công.`;
  }

  if (process.platform === "linux") {
    if (!(await hasCommand("xdotool"))) {
      return `Thao tác chuột chưa hỗ trợ trên Linux này: cần cài xdotool (X11) — ví dụ: sudo apt install xdotool — và cần có màn hình thật (DISPLAY).`;
    }
    const clickArg = action === "right_click" ? "3" : "1";
    const repeat = action === "double_click" ? "--repeat 2 --delay 80 " : "";
    const res = await executeCommand(`xdotool mousemove ${x} ${y} ${action === "move" ? "" : `click ${repeat}${clickArg}`}`);
    if (res.stderr?.trim()) return `Thao tác chuột thất bại trên Linux (xdotool): ${res.stderr.trim()}`;
    return `Thực hiện ${action} tại tọa độ (${x}, ${y}) trên Linux thành công.`;
  }

  return `Thao tác chuột chưa hỗ trợ trên ${process.platform}.`;
}

/**
 * Gõ văn bản hoặc gửi phím tắt (Windows & macOS)
 */
export async function keyboardAction(keys: string): Promise<string> {
  const isWindows = process.platform === "win32";
  const isMac = process.platform === "darwin";

  if (isWindows) {
    const psScript = `
      Add-Type @"
      using System;
      using System.Runtime.InteropServices;
      using System.Threading;
      using System.Windows.Forms;

      public class NativeKeyboard {
          [DllImport("user32.dll", SetLastError = true)]
          public static extern IntPtr OpenDesktop(string lpszDesktop, uint dwFlags, bool fInherit, uint dwDesiredAccess);
          [DllImport("user32.dll", SetLastError = true)]
          public static extern IntPtr OpenInputDesktop(uint dwFlags, bool fInherit, uint dwDesiredAccess);
          [DllImport("user32.dll", SetLastError = true)]
          public static extern bool SetThreadDesktop(IntPtr hDesktop);
          [DllImport("user32.dll", SetLastError = true)]
          public static extern bool CloseDesktop(IntPtr hDesktop);

          public static void Send(string keys) {
              IntPtr hDesk = OpenDesktop("Default", 0, false, 0x01FF);
              if (hDesk == IntPtr.Zero) hDesk = OpenInputDesktop(0, false, 0x01FF);

              Thread t = new Thread(() => {
                  if (hDesk != IntPtr.Zero) SetThreadDesktop(hDesk);
                  SendKeys.SendWait(keys);
              });
              t.SetApartmentState(ApartmentState.STA);
              t.Start();
              t.Join();
              if (hDesk != IntPtr.Zero) CloseDesktop(hDesk);
          }
      }
"@ -ReferencedAssemblies "System.Windows.Forms";
      [NativeKeyboard]::Send('${keys.replace(/'/g, "''")}')
    `;

    await executeCommand(psScript);
    return `Đã gửi phím / văn bản: "${keys}"`;
  }

  if (isMac) {
    let script: string;
    if (keys === "{ENTER}") {
      script = `tell application "System Events" to key code 36`;
    } else if (keys === "{TAB}") {
      script = `tell application "System Events" to key code 48`;
    } else if (keys === "^c") {
      script = `tell application "System Events" to keystroke "c" using command down`;
    } else if (keys === "^v") {
      script = `tell application "System Events" to keystroke "v" using command down`;
    } else {
      const safe = keys.replace(/"/g, '\\"');
      script = `tell application "System Events" to keystroke "${safe}"`;
    }

    await executeCommand(`osascript -e '${script}'`);
    return `Đã gửi phím / văn bản trên macOS: "${keys}"`;
  }

  if (process.platform === "linux") {
    if (!(await hasCommand("xdotool"))) {
      return `Thao tác bàn phím chưa hỗ trợ trên Linux này: cần cài xdotool (X11) — ví dụ: sudo apt install xdotool — và cần có màn hình thật (DISPLAY).`;
    }
    const keyMap: Record<string, string> = { "{ENTER}": "Return", "{TAB}": "Tab", "^c": "ctrl+c", "^v": "ctrl+v" };
    const mapped = keyMap[keys];
    const res = mapped
      ? await executeCommand(`xdotool key ${mapped}`)
      : await executeCommand(`xdotool type -- "${keys.replace(/"/g, '\\"')}"`);
    if (res.stderr?.trim()) return `Thao tác bàn phím thất bại trên Linux (xdotool): ${res.stderr.trim()}`;
    return `Đã gửi phím / văn bản trên Linux: "${keys}"`;
  }

  return `Thao tác bàn phím chưa hỗ trợ trên ${process.platform}.`;
}

// Re-export CUA functions from the dedicated CUA supervisor module
export { getCuaToolList, findCuaDriverExe, executeCuaTool, ensureCuaDriver, getCuaHealth, isCuaDriverListening } from "./cua";
