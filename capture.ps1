param(
  [string]$Mode = 'dsh',
  [long]$Hwnd = 0
)

[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms

Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
namespace DshShot {
  [StructLayout(LayoutKind.Sequential)]
  public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  public static class W32 {
    [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
    [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hWnd, IntPtr hdcBlt, uint nFlags);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr hWnd);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder s, int n);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
    [DllImport("user32.dll")] public static extern int GetSystemMetrics(int nIndex);
    [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lParam);
    [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
    [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  }
}
"@

# PER_MONITOR_AWARE_V2. Without this the process is DPI-unaware: GetWindowRect
# returns virtualised (logical) pixels while PrintWindow paints the window at
# physical scale, so the capture comes out magnified and cropped.
$dpiAware = [DshShot.W32]::SetProcessDpiAwarenessContext([IntPtr](-4))

function Test-AllBlack($bmp) {
  $step = 24
  $w = $bmp.Width
  $h = $bmp.Height
  for ($y = 0; $y -lt $h; $y += $step) {
    for ($x = 0; $x -lt $w; $x += $step) {
      $p = $bmp.GetPixel($x, $y)
      if ($p.R -gt 8 -or $p.G -gt 8 -or $p.B -gt 8) { return $false }
    }
  }
  return $true
}

function Get-ProcessName([int]$processId) {
  try { return [string](Get-Process -Id $processId -ErrorAction Stop).ProcessName } catch { return '' }
}

function Get-WindowList {
  $list = New-Object System.Collections.ArrayList
  $cb = [DshShot.EnumWindowsProc]{
    param($h, $l)
    if ([DshShot.W32]::IsWindowVisible($h)) {
      $len = [DshShot.W32]::GetWindowTextLength($h)
      if ($len -gt 0) {
        $sb = New-Object System.Text.StringBuilder ($len + 2)
        $null = [DshShot.W32]::GetWindowText($h, $sb, $sb.Capacity)
        $title = $sb.ToString()
        if ($title.Trim().Length -gt 0) {
          $r = New-Object DshShot.RECT
          $null = [DshShot.W32]::GetWindowRect($h, [ref]$r)
          [uint32]$procId = 0
          $null = [DshShot.W32]::GetWindowThreadProcessId($h, [ref]$procId)
          [void]$list.Add([pscustomobject]@{
            handle = $h
            title = $title
            pid = [int]$procId
            x = $r.Left
            y = $r.Top
            w = ($r.Right - $r.Left)
            h = ($r.Bottom - $r.Top)
          })
        }
      }
    }
    return $true
  }
  $null = [DshShot.W32]::EnumWindows($cb, [IntPtr]::Zero)
  return $list
}

# The DSH desktop window: the biggest visible top-level window owned by a
# DeepSeek process. Matching on the process name (not the title) keeps this
# working when the window title changes.
function Get-DshWindow {
  $windows = Get-WindowList
  $candidates = @()
  foreach ($w in $windows) {
    $pn = Get-ProcessName $w.pid
    if ($pn -and ($pn -like '*DeepSeek*')) { $candidates += $w }
  }
  if ($candidates.Count -eq 0) { return $null }
  return ($candidates | Sort-Object -Property @{ Expression = { $_.w * $_.h }; Descending = $true })[0]
}

function Get-WindowShot([IntPtr]$handle) {
  if ($handle -eq [IntPtr]::Zero) { return $null }
  $rect = New-Object DshShot.RECT
  $null = [DshShot.W32]::GetWindowRect($handle, [ref]$rect)
  $w = $rect.Right - $rect.Left
  $h = $rect.Bottom - $rect.Top
  if ($w -le 0 -or $h -le 0) { return $null }
  $dpi = 0
  try { $dpi = [int][DshShot.W32]::GetDpiForWindow($handle) } catch { $dpi = 0 }
  $bmp = New-Object System.Drawing.Bitmap($w, $h, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  if ($dpi -gt 0) { try { $bmp.SetResolution($dpi, $dpi) } catch { } }
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $hdc = $g.GetHdc()
  try { $ok = [DshShot.W32]::PrintWindow($handle, $hdc, 2) }
  finally { $g.ReleaseHdc($hdc); $g.Dispose() }
  if (-not $ok) { $bmp.Dispose(); return $null }
  if (Test-AllBlack $bmp) { $bmp.Dispose(); return $null }
  return @{ bitmap = $bmp; x = $rect.Left; y = $rect.Top; w = $w; h = $h; dpi = $dpi }
}

function Get-VirtualScreenRect {
  $x = [DshShot.W32]::GetSystemMetrics(76)
  $y = [DshShot.W32]::GetSystemMetrics(77)
  $w = [DshShot.W32]::GetSystemMetrics(78)
  $h = [DshShot.W32]::GetSystemMetrics(79)
  if ($w -le 0 -or $h -le 0) {
    $x = 0
    $y = 0
    $w = [System.Windows.Forms.SystemInformation]::VirtualScreen.Width
    $h = [System.Windows.Forms.SystemInformation]::VirtualScreen.Height
  }
  return @{ x = $x; y = $y; w = $w; h = $h }
}

function Copy-ScreenBitmap([int]$x, [int]$y, [int]$w, [int]$h) {
  $last = ''
  for ($attempt = 1; $attempt -le 3; $attempt++) {
    try {
      $bmp = New-Object System.Drawing.Bitmap($w, $h, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
      $g = [System.Drawing.Graphics]::FromImage($bmp)
      try { $g.CopyFromScreen($x, $y, 0, 0, (New-Object System.Drawing.Size($w, $h))) }
      finally { $g.Dispose() }
      return $bmp
    } catch {
      $last = $_.Exception.Message
      Start-Sleep -Milliseconds 400
    }
  }
  throw ('CopyFromScreen failed: ' + $last)
}

function Restore-Foreground([IntPtr]$handle) {
  if ($handle -eq [IntPtr]::Zero) { return }
  $fg = [DshShot.W32]::GetForegroundWindow()
  [uint32]$fgThread = 0
  $null = [DshShot.W32]::GetWindowThreadProcessId($fg, [ref]$fgThread)
  $me = [DshShot.W32]::GetCurrentThreadId()
  if ($fgThread -ne 0 -and $fgThread -ne $me) {
    $null = [DshShot.W32]::AttachThreadInput($me, $fgThread, $true)
    $null = [DshShot.W32]::SetForegroundWindow($handle)
    $null = [DshShot.W32]::AttachThreadInput($me, $fgThread, $false)
  } else {
    $null = [DshShot.W32]::SetForegroundWindow($handle)
  }
}

try {
  $bitmap = $null
  $meta = @{}
  $note = ''
  $mode = $Mode.ToLower()

  if ($mode -eq 'screen') {
    # Hide the DSH window first so the picture shows whatever is behind it.
    $dsh = Get-DshWindow
    $wasIconic = $false
    if ($dsh -ne $null) {
      try { $wasIconic = [DshShot.W32]::IsIconic($dsh.handle) } catch { $wasIconic = $false }
      $null = [DshShot.W32]::ShowWindow($dsh.handle, 0)
      Start-Sleep -Milliseconds 450
    }
    $vs = Get-VirtualScreenRect
    try {
      $bitmap = Copy-ScreenBitmap $vs.x $vs.y $vs.w $vs.h
      $meta = @{ x = $vs.x; y = $vs.y; width = $vs.w; height = $vs.h; source = 'copyscreen' }
      if ($dsh -ne $null) {
        if ($wasIconic) { $null = [DshShot.W32]::ShowWindow($dsh.handle, 9) } else { $null = [DshShot.W32]::ShowWindow($dsh.handle, 5) }
        Restore-Foreground $dsh.handle
      } else {
        $note = 'the DSH window could not be found, the capture may contain it'
      }
    } catch {
      if ($dsh -ne $null) {
        if ($wasIconic) { $null = [DshShot.W32]::ShowWindow($dsh.handle, 9) } else { $null = [DshShot.W32]::ShowWindow($dsh.handle, 5) }
        Restore-Foreground $dsh.handle
      }
      throw $_
    }
    Start-Sleep -Milliseconds 250
  } else {
    $target = [IntPtr]::Zero
    if ($mode -eq 'window') {
      $target = [IntPtr]$Hwnd
    } elseif ($mode -eq 'active') {
      $target = [DshShot.W32]::GetForegroundWindow()
    } else {
      $dsh = Get-DshWindow
      if ($dsh -ne $null) { $target = $dsh.handle } else { $target = [DshShot.W32]::GetForegroundWindow() }
    }
    $shot = Get-WindowShot $target
    if ($shot -eq $null) { throw 'this window cannot be rendered' }
    $bitmap = $shot.bitmap
    $meta = @{ x = $shot.x; y = $shot.y; width = $shot.w; height = $shot.h; source = 'printwindow'; dpi = $shot.dpi }
  }

  $ms = New-Object System.IO.MemoryStream
  $bitmap.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
  $bytes = $ms.ToArray()
  $ms.Dispose()
  $bitmap.Dispose()

  $out = [ordered]@{
    ok = $true
    pngBase64 = [Convert]::ToBase64String($bytes)
    width = $meta.width
    height = $meta.height
    x = $meta.x
    y = $meta.y
    source = $meta.source
    note = $note
    dpi = $meta.dpi
    dpiAware = $dpiAware
  }
  $out | ConvertTo-Json -Compress
} catch {
  [ordered]@{ ok = $false; error = $_.Exception.Message } | ConvertTo-Json -Compress
  exit 1
}