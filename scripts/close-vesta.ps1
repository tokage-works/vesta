<#
.SYNOPSIS
  Closes the Vesta that runs from the install folder (%LocalAppData%\Vesta). Used by
  install-local.ps1 and dist-dev.ps1 before they replace it.

.DESCRIPTION
  The window is closed normally, so tabs and settings are saved; a Vesta that has not ended after
  10 seconds is stopped. A `tauri dev` instance (another folder) is left alone.

  WM_CLOSE goes to the app's own window (class "Tauri Window"), found among the process's
  top-level windows. Not Process.CloseMainWindow: while Vesta is minimized, the "main window"
  .NET picks is the single-instance plugin's hidden window, which ignores WM_CLOSE
  (src-tauri/src/hidden_windows.rs), so Vesta was stopped without saving.
#>
$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

Add-Type -Namespace VestaClose -Name Win32 -MemberDefinition @'
public delegate bool EnumProc(IntPtr hwnd, IntPtr lParam);
[DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc proc, IntPtr lParam);
[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr hwnd, System.Text.StringBuilder name, int size);
[DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hwnd, uint msg, IntPtr wParam, IntPtr lParam);

public static System.Collections.Generic.List<IntPtr> AppWindows(uint pid) {
  var found = new System.Collections.Generic.List<IntPtr>();
  EnumWindows((h, _) => {
    uint owner;
    GetWindowThreadProcessId(h, out owner);
    if (owner == pid) {
      var name = new System.Text.StringBuilder(64);
      GetClassName(h, name, name.Capacity);
      if (name.ToString() == "Tauri Window") found.Add(h);
    }
    return true;
  }, IntPtr.Zero);
  return found;
}
'@
$WM_CLOSE = 0x0010

$InstallDir = Join-Path $env:LOCALAPPDATA "Vesta"
$running = @(Get-Process vesta -ErrorAction SilentlyContinue |
    Where-Object { $_.Path -and $_.Path.StartsWith($InstallDir + "\", [StringComparison]::OrdinalIgnoreCase) })
foreach ($p in $running) {
  Write-Host "Closing Vesta (pid $($p.Id))"
  $windows = [VestaClose.Win32]::AppWindows([uint32]$p.Id)
  if ($windows.Count -eq 0) { Write-Warning "Vesta (pid $($p.Id)) has no window to close" }
  foreach ($h in $windows) { [void][VestaClose.Win32]::PostMessage($h, $WM_CLOSE, [IntPtr]::Zero, [IntPtr]::Zero) }
}
foreach ($p in $running) {
  if (-not $p.WaitForExit(10000)) {
    Write-Warning "Vesta (pid $($p.Id)) did not close; stopping it"
    Stop-Process -Id $p.Id -Force
    $p.WaitForExit(5000) | Out-Null
  }
}
