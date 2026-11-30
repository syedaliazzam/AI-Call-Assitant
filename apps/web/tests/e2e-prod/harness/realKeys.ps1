# File: apps/web/tests/e2e-prod/harness/realKeys.ps1
# Purpose: Real Windows key presses for desktop-hotkeys.spec.ts (live-reliability investigation, 30 Nov 2026).
#          Three modes:
#          - send: optionally (-FocusTarget) brings the test's target window to the front with a click on it, then presses a key combination with
#            keybd_event, the same path as a person's keyboard for RegisterHotKey. SAFETY: it presses nothing unless
#            the foreground window is the test's own target window (title below) or a Paramount AI window, so a key
#            the app does not catch can never reach the developer's editor or another app. Prints SENT or BLOCKED.
#          - target: shows a small empty window titled "Kite hotkey test target" (the "other app" a meeting would be)
#            until it is closed.
#          - hold: registers a key globally, as another app would (RegisterHotKey), prints HELD:True/False, and keeps
#            it until the flag file is deleted.
# Used by: apps/web/tests/e2e-prod/desktop-hotkeys.spec.ts
# Never reads or types any text.
param(
  [ValidateSet('send', 'target', 'hold')][string]$Mode = 'send',
  [string]$Keys = '',
  [switch]$FocusTarget,
  [string]$Flag = ''
)

$TargetTitle = 'Kite hotkey test target'

Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class KiteKeys {
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindow(string cls, string title);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int cmd);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int max);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, int dx, int dy, uint data, UIntPtr extra);
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool attach);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool RegisterHotKey(IntPtr hWnd, int id, uint mods, uint vk);
  [DllImport("user32.dll")] public static extern bool UnregisterHotKey(IntPtr hWnd, int id);
}
"@

# Virtual-key codes of the keys the hotkey table uses.
$Vk = @{
  ctrl = 0x11; shift = 0x10; alt = 0x12; enter = 0x0D; space = 0x20; backspace = 0x08; escape = 0x1B
  left = 0x25; up = 0x26; right = 0x27; down = 0x28; '=' = 0xBB; '-' = 0xBD; '0' = 0x30
}
# Arrow keys need the "extended key" flag, or Windows reads them as the number pad's.
$Extended = @('left', 'up', 'right', 'down')

function Get-VkCode([string]$name) {
  if ($Vk.ContainsKey($name)) { return [byte]$Vk[$name] }
  if ($name.Length -eq 1) { return [byte][char]$name.ToUpper() }
  throw "Unknown key $name"
}

if ($Mode -eq 'target') {
  Add-Type -AssemblyName System.Windows.Forms
  $form = New-Object System.Windows.Forms.Form
  $form.Text = $TargetTitle
  $form.Width = 420; $form.Height = 160
  # The bottom-left corner of the main screen, away from the call overlay (top centre by default), which is
  # above every other window and does not take focus when clicked.
  $area = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
  $form.StartPosition = 'Manual'
  $form.Location = New-Object System.Drawing.Point(($area.Left + 20), ($area.Bottom - 180))
  # Always on top of normal windows, so a click at its centre lands on it.
  $form.TopMost = $true
  # Started with a hidden console, Windows applies "hidden" to this process's first ShowWindow: show it twice.
  $form.Show()
  [KiteKeys]::ShowWindow($form.Handle, 5) | Out-Null
  [System.Windows.Forms.Application]::Run($form)
  exit 0
}

if ($Mode -eq 'hold') {
  # MOD_CONTROL 0x2, MOD_ALT 0x1, MOD_SHIFT 0x4, MOD_NOREPEAT 0x4000.
  $mods = 0x4000
  $parts = $Keys.ToLower().Split('+')
  foreach ($part in $parts[0..($parts.Length - 2)]) {
    if ($part -eq 'ctrl') { $mods = $mods -bor 0x2 }
    if ($part -eq 'alt') { $mods = $mods -bor 0x1 }
    if ($part -eq 'shift') { $mods = $mods -bor 0x4 }
  }
  $ok = [KiteKeys]::RegisterHotKey([IntPtr]::Zero, 1, [uint32]$mods, [uint32](Get-VkCode $parts[-1]))
  Write-Output "HELD:$ok"
  [Console]::Out.Flush()
  while (Test-Path -LiteralPath $Flag) { Start-Sleep -Milliseconds 200 }
  if ($ok) { [KiteKeys]::UnregisterHotKey([IntPtr]::Zero, 1) | Out-Null }
  exit 0
}

# send
if ($FocusTarget) {
  $handle = [KiteKeys]::FindWindow($null, $TargetTitle)
  if ($handle -ne [IntPtr]::Zero) {
    # Windows lets only the foreground window's thread move the foreground. Joining that thread's input for a moment
    # (AttachThreadInput) lets this process bring the target forward, wherever other windows are; no click, no mouse.
    [uint32]$ignored = 0
    $foregroundThread = [KiteKeys]::GetWindowThreadProcessId([KiteKeys]::GetForegroundWindow(), [ref]$ignored)
    $ownThread = [KiteKeys]::GetCurrentThreadId()
    [KiteKeys]::AttachThreadInput($ownThread, $foregroundThread, $true) | Out-Null
    [KiteKeys]::ShowWindow($handle, 9) | Out-Null
    [KiteKeys]::BringWindowToTop($handle) | Out-Null
    [KiteKeys]::SetForegroundWindow($handle) | Out-Null
    [KiteKeys]::AttachThreadInput($ownThread, $foregroundThread, $false) | Out-Null
    Start-Sleep -Milliseconds 250
  }
}
$foreground = [KiteKeys]::GetForegroundWindow()
$title = New-Object System.Text.StringBuilder 256
[KiteKeys]::GetWindowText($foreground, $title, 256) | Out-Null
[uint32]$ownerPid = 0
[KiteKeys]::GetWindowThreadProcessId($foreground, [ref]$ownerPid) | Out-Null
$owner = (Get-Process -Id $ownerPid -ErrorAction SilentlyContinue).ProcessName
$safe = ($title.ToString() -eq $TargetTitle) -or ($owner -eq 'Paramount AI')
if (-not $safe) {
  Write-Output "BLOCKED:$owner"
  exit 3
}
$parts = $Keys.ToLower().Split('+')
$codes = @($parts | ForEach-Object { Get-VkCode $_ })
for ($i = 0; $i -lt $codes.Count; $i++) {
  $flags = if ($Extended -contains $parts[$i]) { 1 } else { 0 }
  [KiteKeys]::keybd_event($codes[$i], 0, $flags, [UIntPtr]::Zero)
}
for ($i = $codes.Count - 1; $i -ge 0; $i--) {
  $flags = if ($Extended -contains $parts[$i]) { 3 } else { 2 }
  [KiteKeys]::keybd_event($codes[$i], 0, $flags, [UIntPtr]::Zero)
}
$where = if ($title.ToString() -eq $TargetTitle) { 'target' } else { 'kite' }
Write-Output "SENT:$where"
