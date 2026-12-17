import {randomUUID} from 'node:crypto'
import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {watch,readFileSync} from 'node:fs'
import {dirname,basename} from 'node:path'
import {fileURLToPath} from 'node:url'
import {DatabaseSync} from 'node:sqlite'
import {inbox,file,target} from './inbox.mjs'

const print=value=>console.log(JSON.stringify(value))
function checkThread(){
  if(process.env.CODEX_THREAD_ID!==target)throw Error('Wrong thread')
}
function transport(){
  const child=spawn(process.execPath,['--disable-warning=ExperimentalWarning',fileURLToPath(new URL('../mcp.mjs',import.meta.url))],{windowsHide:true,stdio:['pipe','pipe','inherit']})
  let seq=0,closed=false
  const waiting=new Map()
  function finish(){
    closed=true
    for(const p of waiting.values())p.reject(Error('MCP disconnected'))
    waiting.clear()
  }
  child.once('error',finish)
  child.once('exit',finish)
  child.stdin.on('error',finish)
  createInterface({input:child.stdout}).on('line',line=>{
    let m
    try{m=JSON.parse(line)}catch{return}
    const p=waiting.get(m.id)
    if(!p)return
    waiting.delete(m.id)
    if(m.error||m.result?.isError)p.reject(Error('MCP tool failed'))
    else p.resolve(m.result)
  })
  const send=m=>child.stdin.write(JSON.stringify({jsonrpc:'2.0',...m})+'\n')
  function call(method,params){
    return new Promise((resolve,reject)=>{
      if(closed)return reject(Error('Disconnected'))
      const id=++seq
      const timer=setTimeout(()=>{waiting.delete(id);reject(Error('MCP stalled'))},60000)
      waiting.set(id,{resolve:r=>{clearTimeout(timer);resolve(r)},reject:e=>{clearTimeout(timer);reject(e)}})
      send({id,method,params})
    })
  }
  return {
    async init(){
      await call('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'wecom-live',version:'1'}})
      send({method:'notifications/initialized'})
      if(!(await call('tools/list',{})).tools.some(t=>t.name==='wecom_wait_message'))throw Error('Wait tool unavailable')
    },
    async wait(timeoutSeconds){
      const r=await call('tools/call',{name:'wecom_wait_message',arguments:{timeoutSeconds}})
      return JSON.parse(r.content[0].text)
    },
    close(){child.stdin.end();child.kill()}
  }
}

// Never claim a second question while the first is still owned by this turn.
function untilAcknowledged(receipt){
  return new Promise((resolve,reject)=>{
    let watcher,timer,deadline
    function stop(reason,err){
      watcher?.close();clearTimeout(timer);clearTimeout(deadline)
      if(err)reject(err)
      else resolve(reason)
    }
    function inspect(){
      let db
      try{
        db=new DatabaseSync(file,{readOnly:true})
        db.exec('PRAGMA busy_timeout=300')
        if(db.prepare("SELECT v FROM state WHERE k='paused'").get()?.v==='1')return stop('paused')
        if(!db.prepare("SELECT 1 FROM tasks WHERE status='claimed' AND receipt=?").get(receipt))stop('next')
      }catch(e){
        if([5,6].includes(e.errcode)){clearTimeout(timer);timer=setTimeout(inspect,150)}
        else stop(null,e)
      }finally{db?.close()}
    }
    watcher=watch(dirname(file),(_,name)=>{
      if(name&&!name.startsWith(basename(file)))return
      clearTimeout(timer);timer=setTimeout(inspect,50)
    })
    watcher.on('error',err=>stop(null,err))
    deadline=setTimeout(()=>stop('claim_timeout'),15*60000)
    inspect()
  })
}

async function run(){
  checkThread()
  if(process.argv[2]==='reply'){
    const {receipt,text}=JSON.parse(readFileSync(0,'utf8').replace(/^\uFEFF/,''))
    if(typeof receipt!=='string'||!/^[\da-f-]{36}$/.test(receipt))throw Error('Invalid receipt')
    print(inbox.run('complete',receipt,text??null))
    return
  }
  const seconds=Number(process.argv[2]??50)
  if(!Number.isInteger(seconds)||seconds<1||seconds>50)throw Error('Expected seconds per wait: 1..50')
  const listener=randomUUID()
  const client=transport()
  try{
    await client.init()
    let first=true
    for(;;){
      const status=inbox.run('listen',listener)
      if(status.paused){print(status);break}
      if(first){print(status);first=false}
      const item=await client.wait(seconds)
      if(item.idle&&item.timeout)continue
      print(item)
      if(!item.receipt)break
      const state=await untilAcknowledged(item.receipt)
      if(state!=='next'){print({stopped:state});break}
    }
  }finally{client.close();inbox.run('leave',listener)}
}
run().catch(()=>{print({error:'Listener or acknowledgement failed; check queue status before retrying'});process.exitCode=1})
