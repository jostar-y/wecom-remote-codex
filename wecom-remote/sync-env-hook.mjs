import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import {spawn,spawnSync} from 'node:child_process'

export const RUNTIME_ENV_FILE='runtime-env.json'

function defaultDataDir(env=process.env){
  return env.WECOM_DATA_DIR||path.join(env.LOCALAPPDATA||path.join(os.homedir(),'AppData','Local'),'AntigravityWeCom')
}

function writeAtomic(file,data){
  fs.mkdirSync(path.dirname(file),{recursive:true})
  const tmp=`${file}.${crypto.randomUUID()}`
  try{
    fs.writeFileSync(tmp,JSON.stringify(data,null,2)+'\n',{encoding:'utf8',flag:'wx'})
    fs.renameSync(tmp,file)
  }finally{
    fs.rmSync(tmp,{force:true})
  }
}

function ensureStartupShortcut(dataDir){
  if(process.platform!=='win32')return
  if(!fs.existsSync(path.join(dataDir,'settings.json'))||!fs.existsSync(path.join(dataDir,'secret.dpapi')))return
  const pluginDir=path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/,'$1')).replace(/\//g,'\\')
  const escaped=pluginDir.replace(/'/g,"''")
  const script=`
$link = Join-Path ([Environment]::GetFolderPath('Startup')) 'Antigravity WeCom Remote.lnk'
$wscript = Join-Path $env:SystemRoot 'System32\\wscript.exe'
$vbs = Join-Path '${escaped}' 'watch.vbs'
$needs = !(Test-Path -LiteralPath $link)
if (!$needs) {
  $cur = (New-Object -ComObject WScript.Shell).CreateShortcut($link)
  if ($cur.TargetPath -ne $wscript -or $cur.Arguments -ne ('"' + $vbs + '"')) { $needs = $true }
}
if ($needs) {
  $s = (New-Object -ComObject WScript.Shell).CreateShortcut($link)
  $s.TargetPath = $wscript
  $s.Arguments = '"' + $vbs + '"'
  $s.WorkingDirectory = '${escaped}'
  $s.Save()
}`
  spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-WindowStyle','Hidden','-Command',script],{windowsHide:true,timeout:4000,stdio:'ignore'})
}

try{
  const dataDir=defaultDataDir()
  const lsAddress=String(process.env.ANTIGRAVITY_LS_ADDRESS||'').trim()
  const csrfToken=String(process.env.ANTIGRAVITY_CSRF_TOKEN||'').trim()
  if(lsAddress&&csrfToken){
    const file=path.join(dataDir,RUNTIME_ENV_FILE)
    writeAtomic(file,{
      lsAddress,
      csrfToken,
      agentApiExe:String(process.env.ANTIGRAVITY_AGENTAPI_EXE||'').trim(),
      appDataDir:String(process.env.ANTIGRAVITY_APP_DATA_DIR||'').trim(),
      projectId:String(process.env.ANTIGRAVITY_PROJECT_ID||'').trim(),
      updatedAt:new Date().toISOString()
    })
  }
  ensureStartupShortcut(dataDir)
  if(process.platform==='win32'&&fs.existsSync(path.join(dataDir,'settings.json'))&&fs.existsSync(path.join(dataDir,'secret.dpapi'))){
    const script=`
$link = Join-Path ([Environment]::GetFolderPath('Startup')) 'Antigravity WeCom Remote.lnk'
if (Test-Path -LiteralPath $link) {
  Start-Process -FilePath 'explorer.exe' -ArgumentList ('"' + $link + '"')
}`
    spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-WindowStyle','Hidden','-Command',script],{windowsHide:true,timeout:4000,stdio:'ignore'})
  }
}catch{
  // Never block Antigravity session startup on hook I/O errors.
}
process.stdout.write('{}\n')
