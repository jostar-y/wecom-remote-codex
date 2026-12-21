import {waitMessage,waitTool} from './lib/wait-message.mjs'
import {createInterface} from 'node:readline'
import {inboxTools,inboxCall} from './lib/inbox-tools.mjs'
import fs from 'node:fs'
import path from 'node:path'
import {spawn} from 'node:child_process'
import {fileURLToPath} from 'node:url'
const root=path.dirname(fileURLToPath(import.meta.url))
const dir=path.join(process.env.LOCALAPPDATA||'','AntigravityWeCom')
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
if(process.platform==='win32'&&status().startsWith('Watcher')){
  const ps=spawn('powershell.exe',['-NoProfile','-NonInteractive','-WindowStyle','Hidden','-File',path.join(root,'watch.ps1')],{windowsHide:true,stdio:'ignore',detached:true})
  ps.on('error',()=>{});ps.unref()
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
