param()
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'Stop'
Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
namespace DshShotWin {
  [StructLayout(LayoutKind.Sequential)]
  public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  public static class W32 {
    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lParam);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr hWnd);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder s, int n);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
    [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
  }
}
"@
$aware = [DshShotWin.W32]::SetProcessDpiAwarenessContext([IntPtr](-4))
$list = New-Object System.Collections.ArrayList
$fg = [DshShotWin.W32]::GetForegroundWindow()
$cb = [DshShotWin.EnumWindowsProc]{
  param($h, $l)
  if ([DshShotWin.W32]::IsWindowVisible($h)) {
    $len = [DshShotWin.W32]::GetWindowTextLength($h)
    if ($len -gt 0) {
      $sb = New-Object System.Text.StringBuilder ($len + 2)
      [void][DshShotWin.W32]::GetWindowText($h, $sb, $sb.Capacity)
      $title = $sb.ToString()
      if ($title.Trim().Length -gt 0) {
        $r = New-Object DshShotWin.RECT
        [void][DshShotWin.W32]::GetWindowRect($h, [ref]$r)
        $procId = 0
        [void][DshShotWin.W32]::GetWindowThreadProcessId($h, [ref]$procId)
        [void]$list.Add([ordered]@{
          hwnd = $h.ToInt64()
          title = $title
          pid = [int64]$procId
          foreground = ($h -eq $fg)
          x = $r.Left
          y = $r.Top
          width = ($r.Right - $r.Left)
          height = ($r.Bottom - $r.Top)
        })
      }
    }
  }
  return $true
}
[void][DshShotWin.W32]::EnumWindows($cb, [IntPtr]::Zero)
[ordered]@{ ok = $true; dpiAware = $aware; windows = @($list) } | ConvertTo-Json -Depth 5 -Compress