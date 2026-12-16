import {createInterface} from 'node:readline'
import fs from 'node:fs'
import path from 'node:path'
import {spawn} from 'node:child_process'
import {fileURLToPath} from 'node:url'
const root=path.dirname(fileURLToPath(import.meta.url))
const dir=path.join(process.env.LOCALAPPDATA||'','CodexWeCom')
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
      if(/^(Connected and paired|Connected - pairing required|Waiting for Codex Desktop|Connecting to WeCom|Opening Codex|Starting|Connection\/authentication error\s*\d*)$/.test(line))return line
    }
  }catch{}
  return 'Watcher unavailable. Check status.cmd.'
}
if(process.platform==='win32'&&status().startsWith('Watcher')){
  const ps=spawn('powershell.exe',['-NoProfile','-NonInteractive','-WindowStyle','Hidden','-File',path.join(root,'watch.ps1')],{windowsHide:true,stdio:'ignore',detached:true})
  ps.on('error',()=>{});ps.unref()
}
const name='wecom_remote_status'
createInterface({input:process.stdin}).on('line',line=>{
  let m
  try{m=JSON.parse(line)}catch{return}
  if(m.id==null)return
  let result
  if(m.method==='initialize')result={protocolVersion:m.params.protocolVersion,serverInfo:{name:'wecom-remote',version:'0.2.5'},capabilities:{tools:{}}}
  else if(m.method==='ping')result={}
  else if(m.method==='tools/list')result={tools:[{name,description:'Read local WeCom bridge connection and pairing status without displaying credentials or codes.',inputSchema:{type:'object',properties:{},additionalProperties:false},annotations:{readOnlyHint:true}}]}
  else if(m.method==='tools/call'&&m.params.name===name)result={content:[{type:'text',text:status()}]}
  const response=result?{result}:{error:{code:-32601,message:'Unsupported request'}}
  console.log(JSON.stringify({jsonrpc:'2.0',id:m.id,...response}))
})
