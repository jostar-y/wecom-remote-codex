import {adapter} from '../wecom-remote/lib/host.mjs'
import {server} from '../wecom-remote/lib/rpc.mjs'
import {strict as assert} from 'node:assert'
import {spawn} from 'node:child_process'
import {mkdtempSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import {once} from 'node:events'
const exe=process.env.TEST_CODEX_EXE||'codex.exe'
const dir=mkdtempSync(join(tmpdir(),'wcshared-'))
process.env.CODEX_HOME=dir
import {createServer} from 'node:http'
import {writeFileSync} from 'node:fs'
const mock=createServer((req,res)=>{
  req.resume()
  if(!req.url.endsWith('/responses')){res.writeHead(404);res.end();return}
  res.writeHead(200,{'Content-Type':'text/event-stream'})
  const item={id:'msg_123',type:'message',role:'assistant',phase:'final_answer',content:[{type:'output_text',text:'mock reply',annotations:[]}]}
  const emit=(type,body)=>res.write('data: '+JSON.stringify({type,...body})+'\n\n')
  emit('response.created',{response:{id:'resp_123',status:'in_progress'}})
  emit('response.output_item.added',{output_index:0,item:{...item,content:[]}})
  emit('response.output_text.delta',{output_index:0,content_index:0,item_id:item.id,delta:'mock reply'})
  emit('response.output_item.done',{output_index:0,item})
  emit('response.completed',{response:{id:'resp_123',status:'completed',output:[item]}})
  res.end()
})
mock.listen(0,'127.0.0.1')
await once(mock,'listening')
writeFileSync(join(dir,'config.toml'),`model_provider = "local_mock"
model = "gpt-5"
[model_providers.local_mock]
name = "test"
base_url = "http://127.0.0.1:${mock.address().port}/v1"
wire_api = "responses"
requires_openai_auth = false
supports_websockets = false
`)
async function send(client,threadId,text){
  const {turn}=await client.call('turn/start',{threadId,input:[{type:'text',text,text_elements:[]}]})
  for(let i=0;i<60;i++){
    await wait(150)
    const page=await client.call('thread/turns/list',{threadId,limit:1,itemsView:'full',sortDirection:'desc'})
    const latest=page.data[0]
    if(latest?.id===turn.id&&latest.completedAt){
      assert.equal(latest.status,'completed',latest.error?.message)
      assert(latest.items.some(i=>i.type==='agentMessage'&&i.text==='mock reply'))
      return
    }
  }
  throw Error('Timeout waiting for synthetic model')
}

import {createRemote} from '../wecom-remote/lib/core/remote.mjs'
import {readFileSync} from 'node:fs'
import {defaults} from '../wecom-remote/lib/core/config.mjs'
const pc=await server(exe,dir)
import {DatabaseSync} from 'node:sqlite'
import {createHash} from 'node:crypto'
const phone=await server(exe,dir)
let r
try{
const opts={cwd:dir,sandbox:'read-only',approvalPolicy:'on-request'}
const {thread:{id}}=await pc.call('thread/start',opts)
await send(pc,id,'first')
await wait(1250)
const db=new DatabaseSync(join(dir,'phone-branches.sqlite'))
db.exec('CREATE TABLE branches(owner TEXT,source TEXT,mobile TEXT)')
db.prepare('INSERT INTO branches VALUES(?,?,?)').run(createHash('sha256').update(JSON.stringify(['mock','fake'])).digest('hex'),id,'legacy')
db.close()
writeFileSync(join(dir,'.current'),'legacy')
const sent=[],methods=[]
const rpc=phone.call
phone.call=(method,p)=>{methods.push(method);return rpc(method,p)}
const host=adapter(phone,dir,()=>r)
r=createRemote({host,dir,config:{...defaults(dir),ownerUserId:'fake',botId:'mock'},
 createTransport:()=>({send:async m=>{sent.push(m);return true},start(){},bound(){return true},drain(){},stop(){}})})
r.start()
const message=async text=>r.handleCommand(text,[],{media:false,heartbeatId:text})
const result=await message('mobile1')
console.log(result)
assert(result.includes('已加入原会话'))
assert.equal(readFileSync(join(dir,'.current'),'utf8').trim(),id)
assert((await message('mobile2')).includes('已加入原会话'))
assert((await message('mobile1')).includes('重复消息'))
console.log(await message('队列状态'))
for(let n=0;n<30;n++){
 await wait(1000)
 const state=await host.poll()
 if(sent.length>=2)break
 if(n%5===4)console.log(n+1,state,sent.length)
}
await host.poll()
console.log('notifications',sent.length,JSON.stringify(sent).slice(0,180))
assert.equal(sent.filter(m=>JSON.stringify(m).includes('mock reply')).length,2)
assert.equal(methods.filter(m=>m==='thread/queue/add').length,2)
assert(!methods.includes('thread/fork'))
assert(!methods.includes('turn/start'))
await send(pc,id,'desktop again')
const history=(await pc.call('thread/turns/list',{threadId:id,itemsView:'full',sortDirection:'asc'})).data
assert.deepEqual(history.map(t=>t.items.find(i=>i.type==='userMessage').content[0].text),['first','mobile1','mobile2','desktop again'])
console.log('PASS migration, dedup, round trip, desktop continuation')
pc.close()
await wait(900)
assert(JSON.stringify(await message('released')).includes('mock reply'))
let desk
try{
 desk=await server(exe,dir)
 const resume=async threadId=>{
   for(let i=0;i<40;i++){
     try{return await desk.call('thread/resume',{...opts,threadId})}
     catch(e){if(!e.message.includes('active writer'))throw e}
     await wait(200)
   }
   throw Error('still locked')
 }
 const at=Date.now()
 const back=await resume(id)
 console.log('Desktop reacquired in',Date.now()-at,'ms')
 assert.equal(back.thread.id,id)
 await send(desk,id,'desktop after release')
 console.log('PASS immediate Desktop return')
 const fresh=await host.createSession({cwd:dir})
 const parallel=await host.createSession({cwd:dir})
 await host.prompt(parallel,'three','parallel')
 await Promise.all([host.prompt(fresh,'one','A'),host.prompt(fresh,'two','B')])
 host.releaseIdle(fresh)
 await wait(1800)
 await resume(fresh)
 await resume(parallel)
 const other=(await desk.call('thread/turns/list',{threadId:parallel,itemsView:'full'})).data
 assert.equal(other.length,1)
 assert.equal(other[0].status,'completed')
 console.log('PASS independent concurrent session released')
 const turns=(await desk.call('thread/turns/list',{threadId:fresh,itemsView:'full',sortDirection:'asc'})).data
 assert.deepEqual(turns.map(t=>t.items.find(i=>i.type==='userMessage').content[0].text),['A','B'])
 assert(turns.every(t=>t.status==='completed'))
 console.log('PASS new session, switch during active task, local queue drained, Desktop reacquired')
}finally{desk?.close()}
}finally{
if(r)await r.stop('test',{notify:false})
phone.close();pc.close();mock.close();mock.closeAllConnections()
}
process.exit(0)
