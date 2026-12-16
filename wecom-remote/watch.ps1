$ErrorActionPreference = 'Stop'
$homeDir = Join-Path $env:LOCALAPPDATA 'CodexWeCom'
$state = Join-Path $homeDir 'state.txt'
$settings = Join-Path $homeDir 'settings.json'
$token = Join-Path $homeDir 'secret.dpapi'
$lock = [Threading.Mutex]::new($false,'Local\CodexWeComRemote_' + [Security.Principal.WindowsIdentity]::GetCurrent().User.Value)
try { $held = $lock.WaitOne(0) } catch [Threading.AbandonedMutexException] { $held = $true }
if (!$held) { exit }
function Get-DesktopProcess {
    Get-Process -Name Codex,ChatGPT -ErrorAction SilentlyContinue | Where-Object {
        $_.SessionId -eq [Diagnostics.Process]::GetCurrentProcess().SessionId -and
        $_.Path -and $_.Path -notmatch '\\resources\\codex.exe$' -and
        ($_.Path -match '\\OpenAI\.Codex_[^\\]+\\app\\(?:ChatGPT|Codex)\.exe$' -or
          ($_.ProcessName -eq 'Codex' -and ($_.Path -match '\\app\\Codex\.exe$' -or $_.MainWindowHandle -ne 0)))
    } | Select-Object -First 1
}
function Stop-Bridge {
    if ($child -and !$child.HasExited) {
        try { $child.StandardInput.WriteLine('stop') } catch {}
        if (!$child.WaitForExit(9000)) { $child.Kill() }
    }
}
$child = $null
try {
    while ((Test-Path $settings) -and (Test-Path $token)) {
        try {
            $desktop = Get-DesktopProcess
            $stamp = (Get-Item $settings).LastWriteTimeUtc.Ticks
            if ($child -and (!$desktop -or $stamp -ne $previous -or $child.HasExited)) {
                Stop-Bridge
                $child.Dispose()
                $child = $null
            }
            if (!$desktop) { Set-Content $state 'Waiting for Codex Desktop' -Encoding ascii }
            elseif (!$child) {
                $previous = $stamp
                $exe = Join-Path (Split-Path $desktop.Path) 'resources\codex.exe'
                if (!(Test-Path $exe)) { $exe = (Get-Command codex.exe).Source }
                $node = (Get-Command node.exe).Source
                $psi = [Diagnostics.ProcessStartInfo]::new()
                $psi.FileName = $node
                $psi.WorkingDirectory = $PSScriptRoot
                $psi.Arguments = '"service.mjs" "' + $homeDir + '" "' + $exe + '"'
                $psi.CreateNoWindow = $true
                $psi.UseShellExecute = $false
                $psi.RedirectStandardInput = $true
                Import-Module "$PSHOME\Modules\Microsoft.PowerShell.Security\Microsoft.PowerShell.Security.psd1" -ErrorAction Stop
                $sec = Microsoft.PowerShell.Security\ConvertTo-SecureString -String ([IO.File]::ReadAllText($token))
                try {
                    $child = [Diagnostics.Process]::Start($psi)
                    $child.StandardInput.WriteLine([Net.NetworkCredential]::new('bot',$sec).Password)
                } finally { $sec.Dispose() }
            }
        } catch {
            Set-Content $state ("Startup error at line {0} ({1})" -f $_.InvocationInfo.ScriptLineNumber,$_.Exception.GetType().Name) -Encoding ascii
            Start-Sleep -Seconds 8
        }
        Start-Sleep -Seconds 3
    }
} finally {
    Stop-Bridge
    $lock.ReleaseMutex()
    $lock.Dispose()
}
