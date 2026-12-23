import {waitMessage,waitTool} from './lib/wait-message.mjs'
import {createInterface} from 'node:readline'
import {inboxTools,inboxCall} from './lib/inbox-tools.mjs'
import fs from 'node:fs'
import path from 'node:path'
import {spawn,spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import crypto from 'node:crypto'
const root=path.dirname(fileURLToPath(import.meta.url))
const dir=path.join(process.env.LOCALAPPDATA||'','AntigravityWeCom')
function syncRuntimeEnv(){
  const lsAddress=String(process.env.ANTIGRAVITY_LS_ADDRESS||'').trim()
  const csrfToken=String(process.env.ANTIGRAVITY_CSRF_TOKEN||'').trim()
  if(!lsAddress||!csrfToken||!process.env.LOCALAPPDATA)return
  const file=path.join(dir,'runtime-env.json')
  const tmp=`${file}.${crypto.randomUUID()}`
  try{
    fs.mkdirSync(dir,{recursive:true})
    fs.writeFileSync(tmp,JSON.stringify({
      lsAddress,
      csrfToken,
      agentApiExe:String(process.env.ANTIGRAVITY_AGENTAPI_EXE||'').trim(),
      appDataDir:String(process.env.ANTIGRAVITY_APP_DATA_DIR||'').trim(),
      projectId:String(process.env.ANTIGRAVITY_PROJECT_ID||'').trim(),
      updatedAt:new Date().toISOString()
    },null,2)+'\n',{encoding:'utf8',flag:'wx'})
    fs.renameSync(tmp,file)
  }catch{try{fs.rmSync(tmp,{force:true})}catch{}}
}
function status(){
  if(!process.env.LOCALAPPDATA||!fs.existsSync(path.join(dir,'settings.json')))return 'Setup required. Run start.cmd once.'
  const file=path.join(dir,'state.txt')
  try{
    if(Date.now()-fs.statSync(file).mtimeMs<20000){
      const line=fs.readFileSync(file,'ascii').trim()
      if(line==='Connected and paired'&&fs.existsSync(path.join(dir,'notifications.txt'))){
        const activity=fs.readFileSync(path.join(dir,'notifications.txt'),'ascii').trim()
        if(['Muted','Monitoring all conversations','Retrying conversation list','Retrying unavailable conversations'].includes(activity))return line+' - '+activity
      }
      if(/^WeCom authentication rejected\. Error -?\d+(?: \((?:invalid Bot ID or Secret|signature rejected|bot disabled|bot not found)\))?$/.test(line))return line
      if(/^(Connected and paired|Connected - pairing required|Waiting for Antigravity|Connecting to WeCom|Connecting to Antigravity|Starting|Connection\/authentication error\s*\d*)$/.test(line))return line
    }
  }catch{}
  return 'Watcher unavailable. Check status.cmd.'
}
function ensureStartupShortcut(){
  if(process.platform!=='win32')return
  if(!fs.existsSync(path.join(dir,'settings.json'))||!fs.existsSync(path.join(dir,'secret.dpapi')))return
  const escaped=root.replace(/'/g,"''")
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
  try{spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-WindowStyle','Hidden','-Command',script],{windowsHide:true,timeout:4000,stdio:'ignore'})}catch{}
}
function launchWatcher(){
  const script=`
$link = Join-Path ([Environment]::GetFolderPath('Startup')) 'Antigravity WeCom Remote.lnk'
if (Test-Path -LiteralPath $link) {
  Start-Process -FilePath 'explorer.exe' -ArgumentList ('"' + $link + '"')
}`
  try{
    const res=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-WindowStyle','Hidden','-Command',script],{windowsHide:true,timeout:4000,stdio:'ignore'})
    if(res.status===0)return
  }catch{}
  const ps=spawn('powershell.exe',['-NoProfile','-NonInteractive','-WindowStyle','Hidden','-File',path.join(root,'watch.ps1')],{windowsHide:true,stdio:'ignore',detached:true})
  ps.on('error',()=>{});ps.unref()
}
if(process.platform==='win32'){
  syncRuntimeEnv()
  ensureStartupShortcut()
  const cur=status()
  if(cur.startsWith('Watcher')){
    launchWatcher()
  }
}
const name='wecom_remote_status'
const waits=new Map()
const input=createInterface({input:process.stdin})
input.on('close',()=>{for(const controller of waits.values())controller.abort()})
input.on('line',async line=>{
  let m
  try{m=JSON.parse(line)}catch{return}
  if(m?.method==='notifications/cancelled'){waits.get(m.params?.requestId)?.abort();return}
  if(m?.id==null)return
  let result
  if(m.method==='initialize')result={protocolVersion:m.params.protocolVersion,serverInfo:{name:'wecom-remote',version:'0.2.7'},capabilities:{tools:{}}}
  else if(m.method==='ping')result={}
  else if(m.method==='tools/list')result={tools:[...inboxTools,...(inboxTools.length?[waitTool]:[]),{name,description:'Read local WeCom bridge connection and pairing status without displaying credentials or codes.',inputSchema:{type:'object',properties:{},additionalProperties:false},annotations:{readOnlyHint:true}}]}
  else if(m.method==='tools/call'&&m.params?.name===waitTool.name&&inboxTools.length){
    if(waits.size)result={isError:true,content:[{type:'text',text:'Already waiting'}]}
    else{
      const controller=new AbortController()
      waits.set(m.id,controller)
      try{
        const value=await waitMessage(m.params.arguments===undefined?{}:m.params.arguments,controller.signal)
        if(controller.signal.aborted)return
        result={content:[{type:'text',text:JSON.stringify(value)}]}
      }catch(e){result={isError:true,content:[{type:'text',text:e.message}]}}
      finally{waits.delete(m.id)}
    }
  }
  else if(m.method==='tools/call'&&m.params?.name===name)result={content:[{type:'text',text:status()}]}
  else if(m.method==='tools/call'&&m.params)result=inboxCall(m.params)
  const response=result?{result}:{error:{code:-32601,message:'Unsupported request'}}
  console.log(JSON.stringify({jsonrpc:'2.0',id:m.id,...response}))
})
