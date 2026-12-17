import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import {EventEmitter} from 'node:events'
import {setTimeout as sleep} from 'node:timers/promises'
import {createRemote} from '../wecom-remote/lib/core/remote.mjs'
import {defaults,createBindCode,readUserConfig} from '../wecom-remote/lib/core/config.mjs'
import {WeComTransport} from '../wecom-remote/lib/core/wecom.mjs'
import {adapter,events} from '../wecom-remote/lib/host.mjs'
import {lastTurn} from '../wecom-remote/lib/core/recap.mjs'
import {phoneRoutes} from '../wecom-remote/lib/phone-route.mjs'

test('a Desktop queue timeout never retries the same phone message, even after restart',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'wecom-receipt-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const config={botId:'bot',ownerUserId:'owner'}
  let submissions=0
  const host={
    async phoneLocal(){return false},
    async enqueuePhone(){submissions++;throw Error('timeout')}
  }
  const submit=()=>phoneRoutes(dir,config,host).submit('desktop','hello','msg-1')
  assert.match(await submit(),/未确认/)
  assert.match(await submit(),/重复消息/)
  assert.equal(submissions,1)
})

function fixture(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'wecom-local-test-'))
  const config={...defaults(dir),botId:'fixture',secret:'dummy-token',remoteConfirm:'ask',nameWaitMs:20}
  let r,n=0
  const sent=[],calls=[]
  const thread={id:'test',cwd:dir,preview:'',updatedAt:Date.now()/1000,status:{type:'idle'},turns:[]}
  const api={
    async spawnWorker(){return {call:this.call.bind(this),async end(){},close(){}}},
    async call(method,p){
    calls.push([method,p])
    if(method==='thread/list')return {data:[thread]}
    if(method==='thread/start'||method==='thread/read'||method==='thread/resume')return {thread,model:'m'}
    if(method==='thread/goal/get')return {goal:null}
    if(method==='thread/queue/list')return {data:[]}
    if(method==='model/list')return {data:[{model:'m',isDefault:true,supportedReasoningEfforts:[{reasoningEffort:'high'}]}]}
    if(method==='turn/start')return {turn:{id:'turn-'+ ++n}}
    return {}
  }}
  const client=Object.assign(new EventEmitter(),{connect(){this.emit('authenticated')},disconnect(){},async sendMessage(to,data){sent.push([to,data])}})
  const host=adapter(api,dir,()=>r)
  r=createRemote({host,dir,config,createTransport:opts=>new WeComTransport({...opts,client,textCoalesceMs:1})})
  r.start()
  t.after(async()=>{await r.stop('test',{notify:false});fs.rmSync(dir,{recursive:true,force:true})})
  let seq=0
  const say=async(content,userid='owner')=>{
    client.emit('message',{headers:{req_id:'req'+ ++seq},body:{msgid:'msg'+seq,aibotid:'fixture',chattype:'single',from:{userid},msgtype:'text',text:{content}}})
    await sleep(18);await r.transport.inbound;await sleep(20)
  }
  return {r,api,dir,sent,calls,host,say,bind:()=>say(createBindCode(dir))}
}
test('private binding survives restart without saving the bot secret, help aliases and sessions',async t=>{
  const f=fixture(t)
  await f.bind()
  assert.deepEqual(readUserConfig(f.dir),{ownerUserId:'owner'})
  await f.say('创建会话','other')
  assert.ok(!f.calls.some(([m])=>m==='thread/start'))
  await f.say('创建会话')
  assert.equal(f.calls.filter(([m])=>m==='thread/start').length,1)
  const help=await f.r.handleCommand('帮助')
  assert.deepEqual(await f.r.handleCommand('/help'),help)
  for(const word of ['插话','最近会话','历史会话','权限模式','创建后台会话','产物','重启'])assert.ok(JSON.stringify(help).includes(word))
  await f.say('ping')
  const p=f.calls.find(([m])=>m==='turn/start')[1]
  assert.equal(p.input[0].text,'ping')
  assert.equal(p.sandboxPolicy.type,'readOnly')
  f.api.event('item/completed',{threadId:'test',item:{type:'agentMessage',text:'pong'}})
  f.api.event('turn/completed',{threadId:'test',turn:{id:'turn-1',status:'completed'}})
  await sleep(120)
  assert.match(JSON.stringify(f.sent),/pong/)
})
test('queue, steer, model, permission cap, interrupt and goal',async t=>{
  const {host,calls,api}=fixture(t)
  const id=await host.createSession()
  await host.selectModel(id,{model:'m',reasoningEffort:'high'})
  await assert.rejects(host.setPermission(id,'workspace-write'))
  await host.prompt(id,'wecom-a','first')
  await host.prompt(id,'wecom-b','later')
  await host.prompt(id,'wecom-c','addition','steer')
  assert.equal(calls.filter(([m])=>m==='turn/start').length,1)
  assert.equal(calls.find(([m])=>m==='turn/start')[1].effort,'high')
  assert.equal(calls.find(([m])=>m==='turn/steer')[1].expectedTurnId,'turn-1')
  await host.cancel(id)
  assert.equal(calls.at(-1)[1].turnId,'turn-1')
  api.event('turn/completed',{threadId:id,turn:{id:'turn-1',status:'interrupted'}})
  await sleep(1)
  assert.equal(calls.filter(([m])=>m==='turn/start').length,2)
  await host.goal(id,'pause')
  assert.equal(calls.at(-1)[1].status,'paused')
})
test('saved turn recap includes user and final answer',()=>{
  const tr=lastTurn(events([{status:'completed',items:[{type:'userMessage',content:[{type:'text',text:'question'}]},{type:'agentMessage',text:'answer'}]}]))
  assert.equal(tr.prompt,'question');assert.equal(tr.text,'answer')
})
import {WebSocketServer} from '../wecom-remote/vendor/ws/wrapper.mjs'
import {once} from 'node:events'
test('bundled SDK signs in to loopback and returns the real help menu', {timeout:8000},async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'wecom-ws-test-'))
  const wss=new WebSocketServer({host:'127.0.0.1',port:0})
  await once(wss,'listening')
  const config={...defaults(dir),botId:'fixture',secret:'fake',ownerUserId:'tester',wsUrl:'ws://127.0.0.1:'+wss.address().port,remoteConfirm:'ask'}
  const remote=createRemote({config,dir,host:{async listSessions(){return []}}})
  t.after(async()=>{await remote.stop('test',{notify:false});for(const c of wss.clients)c.terminate();wss.close();fs.rmSync(dir,{recursive:true,force:true})})
  const received=[]
  wss.on('connection',ws=>ws.on('message',data=>{
    const f=JSON.parse(data)
    received.push(f)
    ws.send(JSON.stringify({headers:f.headers,errcode:0,errmsg:'ok'}))
    if(f.cmd==='aibot_subscribe')ws.send(JSON.stringify({cmd:'aibot_msg_callback',headers:{req_id:'message1'},body:{msgid:'one',aibotid:'fixture',chattype:'single',from:{userid:'tester'},msgtype:'text',text:{content:'帮助'}}}))
  }))
  remote.start()
  for(let i=0;i<80&&!JSON.stringify(received).includes('最近会话');i++)await sleep(50)
  assert.equal(received[0]?.cmd,'aibot_subscribe')
  assert.match(JSON.stringify(received),/最近会话/)
})
import {authStatus} from '../wecom-remote/lib/auth-status.mjs'
test('authentication status only exposes known categories and the error number',()=>{
  assert.equal(authStatus(Error('Authentication failed: invalid bot_id or secret, private detail (code: 12345)')),'WeCom authentication rejected. Error 12345 (invalid Bot ID or Secret)')
  assert.equal(authStatus(Error('Authentication failed: sensitive detail (code: 40058)')),'WeCom authentication rejected. Error 40058')
  assert.equal(authStatus(Error('socket error')),'')
})
import {notifications} from '../wecom-remote/lib/notifications.mjs'
const savedTurn=(id,completedAt,text)=>({id,completedAt,status:'completed',items:[
  {type:'agentMessage',phase:'commentary',text:'progress'},
  {type:'agentMessage',phase:'final_answer',text}
]})
test('automatic forwarding across pages and archived threads, with no old answers or duplicate phone turns',async()=>{
  const now=Math.floor(Date.now()/1000)+1
  const sent=[]
  const monitor=notifications(async(method,p)=>{
    if(method==='thread/list'){
      assert.equal(p.currentAccountOnly,true)
      const id=p.archived?'archive':p.cursor?'page2':'page1'
      return {data:[{id,updatedAt:now}],nextCursor:id==='page1'?'more':null}
    }
    return {data:[savedTurn('latest',now,'answer'),savedTurn('phone',now,'phone answer'),
      savedTurn('earlier',now-70,'old'),{status:'interrupted',completedAt:null,items:[]}]}
  },async(t,msg)=>sent.push([t.id,msg]))
  monitor.follow(true)
  for(const id of ['page1','page2','archive'])monitor.handled(id,'phone')
  await monitor.poll();await monitor.poll()
  assert.deepEqual(sent,[['page1','answer'],['page2','answer'],['archive','answer']])
})
test('automatic after pairing, includes sessions previously opened by the bridge, respects mute',async t=>{
  const {host,api,sent,bind,r,dir}=fixture(t)
  assert.equal(host.noticesEnabled,false)
  await bind()
  assert.equal(host.noticesEnabled,true)
  const id=await host.createSession()
  const now=Math.floor(Date.now()/1000)+1
  const original=api.call
  const threads={...api,call:original}
  // Use the production router and transport, with a simulated app-server history.
  let next='a'
  threads.call=async(method,p)=>{
    if(method==='thread/list')return {data:p.archived?[]:[{id,cwd:dir,preview:'Sample',updatedAt:now}]}
    if(method==='thread/turns/list')return {data:[savedTurn(next,now,'published-'+next)]}
    return original(method,p)
  }
  const reader=adapter(threads,dir,()=>r)
  await reader.createSession()
  reader.follow(true)
  await reader.poll();await reader.poll()
  await sleep(40)
  assert.equal(JSON.stringify(sent).split('published-a').length-1,1)
  assert.ok(!JSON.stringify(sent).includes('progress'))
  await r.handleCommand('取关')
  assert.equal(host.noticesEnabled,false)
  assert.ok(fs.existsSync(path.join(dir,'desktop-muted')))
  next='b';await reader.poll()
  assert.ok(!JSON.stringify(sent).includes('published-b'))
  await r.handleCommand('关注')
  assert.equal(host.noticesEnabled,true)
  assert.ok(!fs.existsSync(path.join(dir,'desktop-muted')))
})
test('monitor retries unavailable turns and does not forward an in-progress turn',async()=>{
  const now=Math.floor(Date.now()/1000)+1
  let attempt=0
  const sent=[]
  const monitor=notifications(async(method,p)=>{
    if(method==='thread/list')return {data:p.archived?[]:[{id:'one',updatedAt:now}]}
    if(!attempt++)throw Error('try again')
    if(attempt===2)return {data:[{id:'x',status:'interrupted',completedAt:null,items:[]}]}
    return {data:[savedTurn('x',now,'ready')]}
  },async(_,text)=>sent.push(text))
  monitor.follow(true)
  assert.equal((await monitor.poll()).failures,1)
  await monitor.poll()
  assert.equal(sent.length,0)
  await monitor.poll()
  assert.deepEqual(sent,['ready'])
})
