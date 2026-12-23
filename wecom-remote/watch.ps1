$ErrorActionPreference = 'Stop'
$homeDir = Join-Path $env:LOCALAPPDATA 'AntigravityWeCom'
$state = Join-Path $homeDir 'state.txt'
$settings = Join-Path $homeDir 'settings.json'
$token = Join-Path $homeDir 'secret.dpapi'
$runtimeEnv = Join-Path $homeDir 'runtime-env.json'
$startupLink = Join-Path ([Environment]::GetFolderPath('Startup')) 'Antigravity WeCom Remote.lnk'
$lock = [Threading.Mutex]::new($false,'Local\AntigravityWeComRemote_' + [Security.Principal.WindowsIdentity]::GetCurrent().User.Value)
try { $held = $lock.WaitOne(0) } catch [Threading.AbandonedMutexException] { $held = $true }
if (!$held) { exit }
function Test-PluginDisabled {
    if (!(Test-Path -LiteralPath $runtimeEnv)) { return $false }
    try {
        $envCfg = Get-Content -LiteralPath $runtimeEnv -Raw | ConvertFrom-Json
        if (!$envCfg.lsAddress -or !$envCfg.csrfToken) { return $false }
        $headers = @{ 'x-codeium-csrf-token' = $envCfg.csrfToken }
        $resp = Invoke-RestMethod -Method Post -Uri ("http://" + $envCfg.lsAddress + "/exa.language_server_pb.LanguageServerService/GetAllPlugins") -ContentType 'application/json' -Headers $headers -Body '{}' -TimeoutSec 3
        $plugin = @($resp.plugins) | Where-Object { $_ -and $_.name -eq 'wecom-remote' } | Select-Object -First 1
        return [bool]($plugin -and $plugin.disabled)
    } catch { return $false }
}
function Get-DesktopProcess {
    Get-Process -Name Antigravity -ErrorAction SilentlyContinue | Where-Object {
        $_.SessionId -eq [Diagnostics.Process]::GetCurrentProcess().SessionId -and
        $_.Path -and $_.Path -match '\\antigravity\\Antigravity\.exe$'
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
            if (Test-PluginDisabled) {
                Stop-Bridge
                if (Test-Path -LiteralPath $startupLink) { Remove-Item -LiteralPath $startupLink -Force -ErrorAction SilentlyContinue }
                Set-Content $state 'Plugin disabled' -Encoding ascii
                break
            }
            $desktop = Get-DesktopProcess
            $envStamp = if (Test-Path -LiteralPath $runtimeEnv) { (Get-Item -LiteralPath $runtimeEnv).LastWriteTimeUtc.Ticks } else { 0 }
            $stamp = ((Get-Item $settings).LastWriteTimeUtc.Ticks).ToString() + ':' + $envStamp.ToString()
            if ($child -and (!$desktop -or $stamp -ne $previous -or $child.HasExited)) {
                Stop-Bridge
                $child.Dispose()
                $child = $null
            }
            if (!$desktop) { Set-Content $state 'Waiting for Antigravity' -Encoding ascii }
            elseif (!$child) {
                $previous = $stamp
                $node = (Get-Command node.exe).Source
                $psi = [Diagnostics.ProcessStartInfo]::new()
                $psi.FileName = $node
                $psi.WorkingDirectory = $PSScriptRoot
                $psi.Arguments = '"service.mjs" "' + $homeDir + '"'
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
