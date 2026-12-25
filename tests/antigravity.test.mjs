import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {EventEmitter,once} from 'node:events'
import {setTimeout as sleep} from 'node:timers/promises'
import {createAntigravityClient} from '../wecom-remote/lib/antigravity-client.mjs'
import {
  extractUserText,
  parseTranscript,
  extractTurns,
  transcriptEvents,
  transcriptPath,
  latestUsage
} from '../wecom-remote/lib/antigravity-transcript.mjs'
import {antigravityAdapter} from '../wecom-remote/lib/antigravity-host.mjs'
import {antigravityNotifications} from '../wecom-remote/lib/antigravity-notifications.mjs'
import {requestCancel,getCancel,clearCancel,cancelFilePath} from '../wecom-remote/lib/antigravity-cancel.mjs'
import {spawnSync} from 'node:child_process'
import {lastTurn} from '../wecom-remote/lib/core/recap.mjs'
import {createRemote} from '../wecom-remote/lib/core/remote.mjs'
import {defaults,createBindCode} from '../wecom-remote/lib/core/config.mjs'
import {WeComTransport} from '../wecom-remote/lib/core/wecom.mjs'

function writeSteps(appDataDir,id,steps){
  const file=transcriptPath(appDataDir,id)
  fs.mkdirSync(path.dirname(file),{recursive:true})
  fs.writeFileSync(file,steps.map(s=>JSON.stringify(s)).join('\n')+'\n','utf8')
  return file
}

function makeFakeSpawn(onInvoke){
  return (exe,args,opts)=>{
    const child=new EventEmitter()
    child.stdout=new EventEmitter()
    child.stderr=new EventEmitter()
    child.kill=()=>{}
    queueMicrotask(async()=>{
      try{
        const res=await onInvoke?.(exe,args,opts)
        if(res?.stdout)child.stdout.emit('data',Buffer.from(res.stdout))
        if(res?.stderr)child.stderr.emit('data',Buffer.from(res.stderr))
        child.emit('close',res?.code??0)
      }catch(e){
        child.emit('error',e)
      }
    })
    return child
  }
}

test('transcript parser extracts user requests, turns, tool calls, usage, and recap',()=>{
  const raw='<USER_REQUEST>\nHello Antigravity\n</USER_REQUEST>\n<ADDITIONAL_METADATA>ignored</ADDITIONAL_METADATA>'
  assert.equal(extractUserText(raw),'Hello Antigravity')
  assert.equal(extractUserText('plain prompt'),'plain prompt')

  const steps=parseTranscript([
    JSON.stringify({step_index:0,source:'USER_EXPLICIT',type:'USER_INPUT',created_at:'2026-12-21T10:00:00Z',content:raw}),
    JSON.stringify({step_index:1,source:'MODEL',type:'PLANNER_RESPONSE',created_at:'2026-12-21T10:00:02Z',model:'gemini-4',input_tokens:100,cache_read_tokens:50,output_tokens:20,tool_calls:[{name:'read_file',args:{Path:'a.js'}}]}),
    JSON.stringify({step_index:2,source:'MODEL',type:'PLANNER_RESPONSE',created_at:'2026-12-21T10:00:05Z',model:'gemini-4',input_tokens:120,output_tokens:40,content:'All done.'}),
    '{partial trailing line'
  ].join('\n'))

  assert.equal(steps.length,3)
  const turns=extractTurns(steps)
  assert.equal(turns.length,1)
  assert.equal(turns[0].prompt,'Hello Antigravity')
  assert.equal(turns[0].finalText,'All done.')
  assert.equal(turns[0].toolCalls[0].name,'read_file')

  const usage=latestUsage(steps)
  assert.equal(usage.totalTokens,160)

  const recap=lastTurn(transcriptEvents(steps,'RUN_STATE_IDLE'))
  assert.equal(recap.prompt,'Hello Antigravity')
  assert.equal(recap.text,'All done.')
  assert.equal(recap.status,'done')
})

test('antigravity client sends Connect headers, paginates conversations, and invokes agentapi',async t=>{
  const requests=[]
  const agentCalls=[]
  const server=http.createServer((req,res)=>{
    let body=''
    req.on('data',c=>body+=c)
    req.on('end',()=>{
      const payload=body?JSON.parse(body):{}
      requests.push({url:req.url,headers:req.headers,payload})
      res.setHeader('Content-Type','application/json')
      if(req.url.endsWith('/ListConversations')){
        if(payload.pageToken==='p2'){
          res.end(JSON.stringify({conversations:[{id:'c2',metadata:{},annotations:{},state:{runState:'RUN_STATE_IDLE'}}]}))
        }else{
          res.end(JSON.stringify({conversations:[{id:'c1',metadata:{},annotations:{},state:{runState:'RUN_STATE_IDLE'}}],nextPageToken:'p2'}))
        }
        return
      }
      if(req.url.endsWith('/CreateConversation')){
        res.end(JSON.stringify({conversation:{id:'c-new',metadata:{projectId:payload.projectId},annotations:{},state:{runState:'RUN_STATE_IDLE'}}}))
        return
      }
      if(req.url.endsWith('/GetConversation')){
        res.end(JSON.stringify({conversation:{id:payload.conversationId,metadata:{},annotations:{title:'Test'},state:{runState:'RUN_STATE_IDLE'}}}))
        return
      }
      if(req.url.endsWith('/UpdateConversation')){
        res.end(JSON.stringify({conversation:{id:payload.conversationId,metadata:{},annotations:payload.annotations,state:{runState:'RUN_STATE_IDLE'}}}))
        return
      }
      res.statusCode=404
      res.end(JSON.stringify({message:'not found'}))
    })
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())

  const client=createAntigravityClient({
    lsAddress:`127.0.0.1:${server.address().port}`,
    csrfToken:'test-csrf-token',
    appDataDir:os.tmpdir(),
    agentApiExe:'mock-ls.exe',
    spawnImpl:makeFakeSpawn((exe,args,opts)=>{
      agentCalls.push({exe,args,env:opts.env})
      return {stdout:'sent',code:0}
    })
  })

  const all=await client.listAllConversations()
  assert.deepEqual(all.map(c=>c.id),['c1','c2'])
  assert.equal(requests[0].headers['connect-protocol-version'],'1')
  assert.equal(requests[0].headers['x-antigravity-csrf-token'],'test-csrf-token')

  const created=await client.createConversation({projectId:'proj-1',model:'flash',tags:['wecom']})
  assert.equal(created.id,'c-new')

  const updated=await client.updateConversation('c-new',{archived:false})
  assert.equal(updated.annotations.archived,false)

  await client.sendMessage('c-new','hello world',{model:'pro'})
  assert.deepEqual(agentCalls[0].args,['agentapi','send-message','c-new','hello world'])
  assert.equal(agentCalls[0].env.ANTIGRAVITY_CSRF_TOKEN,'test-csrf-token')
})

test('antigravity host adapter handles binding, session creation, prompt watching, and WeCom reply',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'wecom-ag-test-'))
  const appDataDir=path.join(dir,'ag-data')
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))

  const convs=new Map()
  const sent=[]
  const client={
    config:{appDataDir,projectId:'proj-main'},
    async listAllConversations(){return [...convs.values()]},
    async getConversation(id){return convs.get(id)},
    async createConversation({projectId,tags}){
      const c={id:'conv-1',metadata:{projectId:projectId||'proj-main',tags},annotations:{},state:{runState:'RUN_STATE_IDLE',updateTime:new Date().toISOString()}}
      convs.set(c.id,c)
      writeSteps(appDataDir,c.id,[])
      return c
    },
    async updateConversation(id,annotations){
      const c=convs.get(id)
      c.annotations={...c.annotations,...annotations}
      return c
    },
    async sendMessage(id,content){
      const c=convs.get(id)
      c.state={...c.state,runState:'RUN_STATE_RUNNING',updateTime:new Date().toISOString()}
      setTimeout(()=>{
        writeSteps(appDataDir,id,[
          {step_index:0,source:'USER_EXPLICIT',type:'USER_INPUT',created_at:new Date().toISOString(),content:`<USER_REQUEST>\n${content}\n</USER_REQUEST>`},
          {step_index:1,source:'MODEL',type:'PLANNER_RESPONSE',created_at:new Date().toISOString(),tool_calls:[{name:'run_command',args:{}}]},
          {step_index:2,source:'MODEL',type:'PLANNER_RESPONSE',created_at:new Date().toISOString(),content:'pong from antigravity'}
        ])
        c.state={...c.state,runState:'RUN_STATE_IDLE',updateTime:new Date().toISOString()}
      },25)
    }
  }

  let r
  const wecomClient=Object.assign(new EventEmitter(),{
    connect(){this.emit('authenticated')},
    disconnect(){},
    async sendMessage(to,data){sent.push([to,data])}
  })
  const host=antigravityAdapter(client,dir,()=>r,{dataDir:dir,projectNames:{'proj-main':'My Repo','abc12345-0000-0000-0000-000000000000':'Work'},pollIntervalMs:20,idleGraceMs:500})
  const config={...defaults(dir),botId:'ag-bot',secret:'dummy-token',remoteConfirm:'ask',nameWaitMs:20}
  r=createRemote({host,dir,config,createTransport:opts=>new WeComTransport({...opts,client:wecomClient,textCoalesceMs:1})})
  r.start()
  t.after(async()=>{host.close();await r.stop('test',{notify:false})})

  let seq=0
  const say=async(content,userid='owner')=>{
    wecomClient.emit('message',{headers:{req_id:'req'+ ++seq},body:{msgid:'msg'+seq,aibotid:'ag-bot',chattype:'single',from:{userid},msgtype:'text',text:{content}}})
    await sleep(25);await r.transport.inbound;await sleep(25)
  }

  await say(createBindCode(dir))
  assert.equal(host.noticesEnabled,true)

  await assert.rejects(host.setPermission('conv-1','workspace-write'))
  await say('创建会话')
  assert.ok(convs.has('conv-1'))

  const ws=await host.workspaces()
  assert.equal(ws.items.find(w=>w.id==='proj-main').title,'My Repo')

  // Verify automatic workspace label resolution via getConversationMetadata fallback.
  convs.set('conv-auto',{id:'conv-auto',metadata:{projectId:'proj-auto-1234'},annotations:{title:'Auto'},state:{runState:'RUN_STATE_IDLE',updateTime:new Date().toISOString()}})
  client.getConversationMetadata=async()=>({stdout:JSON.stringify({response:{conversationMetadata:{metadata:{workspaces:[{workspaceFolderAbsoluteUri:'file:///d:/work_hook'}]}}}})
  })
  await host.listSessions()
  const wsAuto=await host.workspaces()
  assert.equal(wsAuto.items.find(w=>w.id==='proj-auto-1234').title,'work_hook')

  const cancelRes=await host.cancel('conv-1')
  assert.equal(cancelRes.kind,'success')
  assert.ok(getCancel(cancelFilePath(dir),'conv-1'))

  await say('ping')
  // Starting a new prompt automatically clears the previous cancel marker.
  assert.equal(getCancel(cancelFilePath(dir),'conv-1'),null)
  await sleep(180)
  assert.match(JSON.stringify(sent),/pong from antigravity/)

  const snap=await host.snapshot('conv-1')
  assert.equal(lastTurn(snap).text,'pong from antigravity')
})

test('antigravity notifications forward newly completed replies once and skip running or handled turns',async t=>{
  const appDataDir=fs.mkdtempSync(path.join(os.tmpdir(),'wecom-ag-notify-'))
  t.after(()=>fs.rmSync(appDataDir,{recursive:true,force:true}))

  const future=Date.now()+2000
  const iso=ms=>new Date(ms).toISOString()

  writeSteps(appDataDir,'active-1',[
    {step_index:0,source:'USER_EXPLICIT',type:'USER_INPUT',created_at:iso(future-10000),content:'old'},
    {step_index:1,source:'MODEL',type:'PLANNER_RESPONSE',created_at:iso(future-10000),content:'old answer'},
    {step_index:2,source:'USER_EXPLICIT',type:'USER_INPUT',created_at:iso(future),content:'new'},
    {step_index:3,source:'MODEL',type:'PLANNER_RESPONSE',created_at:iso(future),content:'fresh answer'}
  ])
  writeSteps(appDataDir,'running-1',[
    {step_index:0,source:'USER_EXPLICIT',type:'USER_INPUT',created_at:iso(future),content:'working'},
    {step_index:1,source:'MODEL',type:'PLANNER_RESPONSE',created_at:iso(future),content:'partial'}
  ])
  writeSteps(appDataDir,'handled-1',[
    {step_index:0,source:'USER_EXPLICIT',type:'USER_INPUT',created_at:iso(future),content:'phone'},
    {step_index:1,source:'MODEL',type:'PLANNER_RESPONSE',created_at:iso(future),content:'phone answer'}
  ])

  const rows=[
    {id:'active-1',metadata:{},annotations:{},state:{runState:'RUN_STATE_IDLE',updateTime:iso(future)}},
    {id:'running-1',metadata:{},annotations:{},state:{runState:'RUN_STATE_RUNNING',updateTime:iso(future)}},
    {id:'handled-1',metadata:{},annotations:{},state:{runState:'RUN_STATE_IDLE',updateTime:iso(future)}}
  ]
  const delivered=[]
  const monitor=antigravityNotifications(
    {async listAllConversations(){return rows}},
    appDataDir,
    async(info,text)=>{delivered.push([info.sessionId,info.title,text])},
    {toInfo:c=>({sessionId:c.id,title:c.annotations?.title||'Titled'})}
  )
  monitor.follow(true)
  monitor.handled('handled-1','0')
  await monitor.poll()
  await monitor.poll()
  assert.deepEqual(delivered,[['active-1','Titled','fresh answer']])
})

test('cancel marker and PreToolUse hook deny cancelled conversations and allow others',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'wecom-ag-cancel-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const file=cancelFilePath(dir)
  const hookScript=path.resolve('wecom-remote/cancel-hook.mjs')
  const runHook=conversationId=>{
    const res=spawnSync(process.execPath,[hookScript],{
      input:JSON.stringify({conversationId}),
      env:{...process.env,WECOM_CANCEL_FILE:file},
      encoding:'utf8'
    })
    assert.equal(res.status,0)
    return JSON.parse(res.stdout.trim())
  }

  assert.deepEqual(runHook('conv-a'),{decision:'allow'})

  requestCancel(file,'conv-a',{ttlMs:60000,reason:'Stopped from WeCom'})
  assert.deepEqual(runHook('conv-a'),{decision:'deny',reason:'Stopped from WeCom'})
  assert.deepEqual(runHook('conv-b'),{decision:'allow'})

  // Expired entries are ignored and cleared automatically.
  requestCancel(file,'conv-expired',{ttlMs:-1000})
  assert.equal(getCancel(file,'conv-expired'),null)
  assert.deepEqual(runHook('conv-expired'),{decision:'allow'})

  clearCancel(file,'conv-a')
  assert.deepEqual(runHook('conv-a'),{decision:'allow'})
})
