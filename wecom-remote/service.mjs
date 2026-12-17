import fs from 'node:fs'
import {inbox,file as inboxFile} from './lib/inbox.mjs'
import path from 'node:path'
import {createInterface} from 'node:readline'
import {server} from './lib/rpc.mjs'
import {adapter} from './lib/host.mjs'
import {authStatus} from './lib/auth-status.mjs'
import {createRemote} from './lib/core/remote.mjs'
import {defaults,createBindCode,readBind,readUserConfig,validateCredentials} from './lib/core/config.mjs'

const [dir,exe]=process.argv.slice(2)
const file=name=>path.join(dir,name)
const state=value=>fs.writeFileSync(file('state.txt'),value,'ascii')
let api,remote,stopping=false,tick
async function shutdown(restart=false){
  if(stopping)return
  stopping=true
  clearInterval(tick)
  const hard=setTimeout(()=>process.exit(1),7000)
  try{await remote?.stop('Codex Remote offline',{notify:restart})}finally{
    api?.close();clearTimeout(hard);process.exit(restart?10:0)
  }
}
async function main(secret){
  const settings=JSON.parse(fs.readFileSync(file('settings.json'),'utf8').replace(/^\uFEFF/,''))
  const config={...defaults(dir),botId:settings.botId,secret,ownerUserId:readUserConfig(dir).ownerUserId||'',
    remoteConfirm:'ask',remoteConfirmTimeoutMs:300000}
  validateCredentials(config)
  state('Opening Codex')
  api=await server(exe,settings.root,()=>void shutdown())
  const host=adapter(api,settings.root,()=>remote,{allowWrite:settings.allowWrite===true})
  let fault=''
  remote=createRemote({dir,host,config,onRestart:()=>void shutdown(true)})
  state('Connecting to WeCom')
  remote.start()
  remote.transport.client.on('error',e=>{
    const rejection=authStatus(e)
    if(rejection)fault=rejection
    else if(!fault.startsWith('WeCom authentication rejected'))fault='Connection/authentication error '+(String(e?.code||'').match(/^[A-Z_0-9]+$/)?.[0]||'')
  })
  remote.transport.client.on('authenticated',()=>{
    fault=''
    if(!config.ownerUserId&&!readBind(dir))createBindCode(dir)
  })
  let count=0,flushing=false,lastVersion=''
  // Reuse the bridge's existing local health tick; never invoke a model while idle.
  async function drainAnswers(){
    if(flushing||stopping||!host.noticesEnabled||!config.ownerUserId)return
    flushing=true
    try{
      const stat=fs.statSync(inboxFile,{throwIfNoEntry:false})
      if(!stat)return
      const version=stat.mtimeMs+':'+stat.size
      if(version===lastVersion)return
      const sent=await inbox.flush(config.ownerUserId,config.botId,text=>remote.transport.send(text))
      lastVersion=sent?'':version
    }catch{lastVersion=''}
    finally{flushing=false}
  }
  const health=(value)=>fs.writeFileSync(file('notifications.txt'),value,'ascii')
  async function scan(){
    try{
      const result=await host.poll()
      if(result)health(result.failures?'Retrying unavailable conversations':'Monitoring all conversations')
    }catch{health('Retrying conversation list')}
  }
  tick=setInterval(()=>{
    const {connected,bound}=remote.transport.status()
    state(connected?(bound?'Connected and paired':'Connected - pairing required'):fault||'Connecting to WeCom')
    if(connected&&bound)void drainAnswers()
    if(!bound||!host.noticesEnabled)health(bound?'Muted':'Waiting for pairing')
    else if(count++%5===0)void scan()
  },1000)
}
const lines=createInterface({input:process.stdin})
let first=true
lines.on('line',line=>{
  if(first){first=false;void main(line.trim()).catch(()=>{state('Startup failed. Verify Codex login and project path.');void shutdown()})}
  else if(line==='stop')void shutdown()
})
lines.on('close',()=>void shutdown())
