param([ValidateSet('setup','pair','status','disable','update')][string]$Action='setup')
$ErrorActionPreference='Stop'
$dir=Join-Path $env:LOCALAPPDATA 'AntigravityWeCom'
$link=Join-Path ([Environment]::GetFolderPath('Startup')) 'Antigravity WeCom Remote.lnk'
$token=Join-Path $dir 'secret.dpapi'
$settings=Join-Path $dir 'settings.json'
$state=Join-Path $dir 'state.txt'
$bind=Join-Path $dir 'bind.json'
function Show-BridgeState {
    if (!(Test-Path $settings)) { Write-Host 'Disabled. Run start.cmd once.'; return }
    if (Test-Path $state) {
        if ((Get-Item $state).LastWriteTime -lt (Get-Date).AddSeconds(-20)) { Write-Host 'Watcher offline. Run start.cmd.'; return }
        $value=(Get-Content $state -Raw).Trim()
        Write-Host $value
        $noticePath=Join-Path $dir 'notifications.txt'
        if ($value -eq 'Connected and paired' -and (Test-Path $noticePath)) {
            Write-Host (Get-Content $noticePath -Raw)
        }
        if ($value -eq 'Connected - pairing required' -and (Test-Path $bind)) {
            $b=Get-Content $bind -Raw | ConvertFrom-Json
            if ($b.expiresAt -gt [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()) {
                Write-Host 'Send this code only in a private chat to your bot:' $b.code
            } else { Write-Host 'Expired. Run pair.cmd to renew.' }
        }
    } else { Write-Host 'Waiting for watcher' }
}
if ($Action -eq 'disable') {
    foreach ($f in @($link,$settings,$token,$bind)) { if (Test-Path -LiteralPath $f) { Remove-Item -LiteralPath $f } }
    Write-Host 'Automatic startup disabled. Local pairing and message files retained.'
    return
}
if ($Action -eq 'status') { Show-BridgeState; return }
if ($Action -eq 'update') {
    if (!(Test-Path $settings)) { throw 'Run start.cmd first.' }
    Import-Module "$PSHOME\Modules\Microsoft.PowerShell.Security\Microsoft.PowerShell.Security.psd1"
    $cfg=Get-Content $settings -Raw | ConvertFrom-Json
    $paired=Test-Path (Join-Path $dir 'config.json')
    Write-Host '1  Existing bot - copy both fields from the SAME long-connection bot in WeCom.'
    if (!$paired) { Write-Host '2  New bot - scan a QR code in WeCom to create a separate bot.' }
    $choice=Read-Host 'Select 1 or 2 (Enter to cancel)'
    if ($choice -eq '1') {
        $bot=(Read-Host 'Bot ID from WeCom').Trim()
        if (!$bot -or $bot -match '\s') { throw 'A Bot ID is required.' }
        if ($paired -and $bot -cne $cfg.botId) { throw 'Run start.cmd to change a paired bot.' }
        if ($bot -cne $cfg.botId) { Write-Host 'This ID differs from the previous saved ID.' }
        $sec=Read-Host 'Matching Secret (hidden)' -AsSecureString
        try {
            if (!$sec.Length) { throw 'No changes made.' }
            $encrypted=ConvertFrom-SecureString $sec
        } finally { $sec.Dispose() }
    } elseif ($choice -eq '2' -and !$paired) {
        . (Join-Path $PSScriptRoot 'qr-window.ps1')
        $pair=Request-WeComBot
        $bot=$pair.botId
        $encrypted=$pair.encrypted
    } else { return }
    $cfg.botId=$bot
    [IO.File]::WriteAllText($token,$encrypted)
    if (Test-Path $bind) { Remove-Item -LiteralPath $bind }
    Set-Content $state 'Reconnecting' -Encoding ascii
    $cfg | ConvertTo-Json | Set-Content $settings -Encoding utf8
    Start-Process -FilePath (Join-Path $PSHOME 'powershell.exe') -ArgumentList ('-NoProfile -NonInteractive -WindowStyle Hidden -File "' + (Join-Path $PSScriptRoot 'watch.ps1') + '"') -WindowStyle Hidden
    Start-Sleep -Seconds 5
    for ($i=0;$i -lt 30;$i++) {
        if ((Get-Content $state -Raw) -match '^(Connected|WeCom authentication rejected|Startup error|Waiting for Antigravity)') { break }
        Start-Sleep -Seconds 1
    }
    Show-BridgeState
    return
}
if ($Action -eq 'pair') {
    if (!(Test-Path $settings)) { throw 'Run start.cmd first.' }
    if (Test-Path (Join-Path $dir 'config.json')) { throw 'Already paired. Run start.cmd and choose to reset pairing.' }
    & node.exe (Join-Path $PSScriptRoot 'renew.mjs') $dir
    Show-BridgeState
    return
}
if ([int](node.exe -p "process.versions.node.split('.')[0]") -lt 22) { throw 'Node 22.19 or newer required' }
Import-Module "$PSHOME\Modules\Microsoft.PowerShell.Security\Microsoft.PowerShell.Security.psd1" -ErrorAction Stop
$defaultBot=''
$root=Join-Path $env:USERPROFILE 'Documents'
$lsAddress=$env:ANTIGRAVITY_LS_ADDRESS
$csrfToken=$env:ANTIGRAVITY_CSRF_TOKEN
$projectId=$env:ANTIGRAVITY_PROJECT_ID
if (Test-Path $settings) {
    $old=Get-Content $settings -Raw | ConvertFrom-Json
    $defaultBot=$old.botId
    if ($old.root) { $root=$old.root }
    if (!$lsAddress -and $old.lsAddress) { $lsAddress=$old.lsAddress }
    if (!$csrfToken -and $old.csrfToken) { $csrfToken=$old.csrfToken }
    if (!$projectId -and $old.projectId) { $projectId=$old.projectId }
}
Write-Host 'Close any previous manual listener. The paired account can list and message your Antigravity conversations and receive files.'
Write-Host 'Windows will start the listener with Antigravity under your account. Use disable.cmd to stop it.'
$prompt=if ($defaultBot) {'Bot ID (Enter to reuse saved ID)'} else {'WeCom long-connection Bot ID'}
$bot=(Read-Host $prompt).Trim()
if (!$bot) { $bot=$defaultBot }
if (!$bot -or $bot -match '\s') { throw 'Enter the Bot ID from your WeCom intelligent bot settings.' }
$folder=Read-Host "Default project folder [$root]"
if ($folder) { $root=$folder.Trim('"') }
if (!(Test-Path -LiteralPath $root -PathType Container)) { throw 'Project folder not found' }
$root=(Get-Item -LiteralPath $root).FullName
$allow=(Read-Host 'Allow the phone to select workspace-write permission? [y/N]') -eq 'y'
$reset=(Test-Path (Join-Path $dir 'config.json')) -and ((!$old) -or $old.botId -ne $bot -or (Read-Host 'Reset existing pairing and archive local state? [y/N]') -eq 'y')
if ($old -and $old.botId -ne $bot) { $reset=$true }
$sec=Read-Host 'WeCom bot secret (saved with Windows DPAPI)' -AsSecureString
if (!$sec.Length) { throw 'Secret required' }
$encrypted=ConvertFrom-SecureString $sec
$sec.Dispose()
if ($reset) {
    if (Test-Path $settings) { Rename-Item -LiteralPath $settings -NewName 'disabled.json' }
    Start-Sleep -Seconds 13
    Rename-Item -LiteralPath $dir -NewName ('AntigravityWeCom-archive-'+[guid]::NewGuid().ToString('N'))
}
New-Item -ItemType Directory -Force -Path $dir | Out-Null
[IO.File]::WriteAllText($token,$encrypted)
if (Test-Path $state) { Set-Content $state 'Starting' -Encoding ascii }
if (Test-Path $bind) { Remove-Item -LiteralPath $bind }
$cfgObj=@{botId=$bot;root=$root;allowWrite=$allow}
if ($lsAddress) { $cfgObj.lsAddress=$lsAddress }
if ($csrfToken) { $cfgObj.csrfToken=$csrfToken }
if ($projectId) { $cfgObj.projectId=$projectId }
$cfgObj | ConvertTo-Json | Set-Content $settings -Encoding utf8
$shortcut=(New-Object -ComObject WScript.Shell).CreateShortcut($link)
$shortcut.TargetPath=Join-Path $PSHOME 'powershell.exe'
$shortcut.Arguments='-NoProfile -NonInteractive -WindowStyle Hidden -File "' + (Join-Path $PSScriptRoot 'watch.ps1') + '"'
$shortcut.WorkingDirectory=$PSScriptRoot
$shortcut.Save()
Start-Process -FilePath $shortcut.TargetPath -ArgumentList $shortcut.Arguments -WindowStyle Hidden
Write-Host 'Startup registered. Keep Antigravity open.'
for ($i=0;$i -lt 35;$i++) {
    Start-Sleep -Seconds 1
    if ((Test-Path $state) -and (Get-Content $state -Raw) -match '^(Connected|Waiting for Antigravity|Connection/authentication|Startup error|WeCom authentication rejected)') { break }
}
Show-BridgeState
