function Request-WeComBot {
    Add-Type -AssemblyName System.Windows.Forms
    Add-Type -AssemblyName System.Drawing
    $psi=[Diagnostics.ProcessStartInfo]::new()
    $psi.FileName=(Get-Command node.exe).Source
    $psi.WorkingDirectory=$PSScriptRoot
    $psi.Arguments='qr-setup.mjs'
    $psi.UseShellExecute=$false
    $psi.CreateNoWindow=$true
    $psi.RedirectStandardOutput=$true
    $psi.EnvironmentVariables['WECOM_SETUP_PIPE']='1'
    $proc=[Diagnostics.Process]::Start($psi)
    $form=[Windows.Forms.Form]::new()
    try {
        $png=$proc.StandardOutput.ReadLine()
        if (!$png) { throw 'WeCom QR service unavailable. Choose option 1 for manual entry.' }
        $stream=[IO.MemoryStream]::new([Convert]::FromBase64String($png))
        $form.Text='Scan in WeCom to create a new bot'
        $form.StartPosition='CenterScreen'
        $form.ClientSize=[Drawing.Size]::new(390,390)
        $form.BackColor=[Drawing.Color]::White
        $form.BackgroundImageLayout='Center'
        $form.BackgroundImage=[Drawing.Image]::FromStream($stream)
        $form.Show()
        $next=$proc.StandardOutput.ReadLineAsync()
        while (!$next.IsCompleted) {
            [Windows.Forms.Application]::DoEvents()
            if (!$form.Visible) { throw 'Cancelled. The current settings were kept.' }
            Start-Sleep -Milliseconds 150
        }
        if (!$next.Result) { throw 'QR setup expired or failed. Existing settings were kept.' }
        $pair=$next.Result | ConvertFrom-Json
        if (!$pair.botId -or !$pair.encrypted) { throw 'Incomplete QR result.' }
        return $pair
    } finally {
        $form.Dispose()
        if ($stream) { $stream.Dispose() }
        if (!$proc.HasExited) { $proc.Kill() }
        $proc.Dispose()
    }
}
