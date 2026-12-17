import {notifications} from './notifications.mjs'
import path from 'node:path'
import fs from 'node:fs'
import {randomUUID} from 'node:crypto'

const kind=s=>s==='interrupted'?'aborted':s==='failed'?'error':'completed'
const success={kind:'success',text:''}
const styles={standard:'',minimal:'Answer concisely. Minimize unnecessary tool calls.',cordis:'Act as a creative collaborator. Explore original solutions.',ptc:'Plan complex work and use small, verifiable programs to solve it when appropriate.'}
const goalView=g=>g?{goal:{objective:g.objective,phase:g.status}}:null
function itemEvents(i){
  if(i.type==='userMessage')return [{type:'user/message',data:{source:{kind:'user'},content:i.content}}]
  if(i.type==='agentMessage')return [{type:'assistant/message',data:{message:{content:[{type:'text',text:i.text}]}}}]
  if(i.type==='fileChange'&&i.status==='completed')return i.changes.filter(c=>c.kind?.type!=='delete').map(c=>({type:'tool/call',data:{name:'write',arguments:{path:c.path}}}))
  if(i.type==='commandExecution')return [{type:'tool/call',data:{name:'bash',arguments:{command:i.command}}}]
  return []
}
export function events(turns){
  const out=[]
  for(const t of turns){
    out.push({type:'turn/start',time:t.startedAt*1000})
    for(const i of t.items||[])out.push(...itemEvents(i))
    if(t.status!=='inProgress')out.push({type:'turn/end',time:t.completedAt*1000,data:{reason:{kind:kind(t.status)}}})
  }
  return out.map((e,seq)=>({...e,seq}))
}

export function adapter(api,root,remote,{allowWrite=false}={}){
  const sessions=new Map(), opened=new Set(), loading=new Map()
  const pending=new Map(), running=new Map(), queues=new Map(), prefs=new Map(), usage=new Map()
  // Keep the long-lived connection for reads and the Desktop queue only.
  const workers=new Map(), closing=new Map()
  const busy=id=>running.has(id)||pending.has(id)||loading.has(id)||queues.get(id)?.length
  function schedule(id,ms=1000){
    const w=workers.get(id)
    if(!w)return
    clearTimeout(w.timer)
    const epoch=++w.epoch
    w.timer=setTimeout(async()=>{
      const current=()=>workers.get(id)===w&&epoch===w.epoch
      if(!current()||busy(id))return
      try{
        const {thread}=await w.api.call('thread/read',{threadId:id})
        const {data}=await w.api.call('thread/queue/list',{threadId:id})
        const {goal}=await w.api.call('thread/goal/get',{threadId:id})
        if(!current()||busy(id))return
        if(!thread.status||thread.status.type==='active'||data.length||goal?.status==='active'){
          schedule(id,3000)
          return
        }
        workers.delete(id)
        opened.delete(id)
        queues.delete(id)
        const done=w.api.end().finally(()=>closing.delete(id))
        closing.set(id,done)
      }catch{
        // Never terminate a worker if the server cannot confirm that it is idle.
        if(current())schedule(id,3000)
      }
    },ms)
    w.timer.unref()
  }
  async function open(method,params){
    if(!api.spawnWorker)throw Error("当前连接不支持临时会话，请更新企微插件")
    let id
    const w={epoch:0}
    w.api=await api.spawnWorker(()=>{
      if(!id||workers.get(id)!==w)return
      clearTimeout(w.timer)
      workers.delete(id)
      opened.delete(id)
      const active=running.delete(id)
      const rest=queues.get(id)||[]
      queues.delete(id)
      const r=remote()
      if(!r||r.stopped)return
      const error={kind:'error',error:'临时 Codex 进程已断开，请核对会话后再试'}
      if(active){r.turnEnd(id,error);r.sessionStatus(id,false)}
      for(const m of rest){r.turnBegin(id,m);r.turnEnd(id,error)}
    })
    w.api.event=(method,p)=>api.event(method,p)
    w.api.request=(method,p)=>api.request(method,p)
    try{
      const a=await w.api.call(method,params)
      id=a.thread.id
      workers.set(id,w)
      schedule(id,method==='thread/start'?60000:5000)
      return a
    }catch(e){w.api.close();throw e}
  }
  function call(method,params={}){
    if(method==='thread/start'||method==='thread/resume')return open(method,params)
    const w=workers.get(params.threadId)
    if(!w)return api.call(method,params)
    return w.api.call(method,params)
  }


  const choices=id=>{if(!prefs.has(id))prefs.set(id,{permission:'read-only',style:'standard'});return prefs.get(id)}
  const info=t=>({sessionId:t.id,cwd:t.cwd,updatedAt:t.updatedAt*1000,agentAvailable:opened.has(t.id),
    running:running.has(t.id)||t.status?.type==='active',blank:!t.preview&&!t.turns?.length,
    title:t.name||t.preview?.slice(0,64)||'',prompts:t.preview?[t.preview]:[],sub:false})
  function remember(t){sessions.set(t.id,t);return t}
  async function read(threadId,includeTurns=false){
    return remember((await call('thread/read',{threadId,includeTurns})).thread)
  }
  async function load(threadId){
    if(closing.has(threadId))await closing.get(threadId)
    if(opened.has(threadId)){schedule(threadId,5000);return}
    if(!loading.has(threadId))loading.set(threadId,(async()=>{
      const t=await read(threadId,true)
      if(t.status?.type==='active'||t.turns?.at(-1)?.status==='inProgress')throw Object.assign(Error('请先在原窗口结束当前任务'),{code:'THREAD_BUSY'})
      const a=await call('thread/resume',{threadId,sandbox:choices(threadId).permission,approvalPolicy:'on-request'})
      remember(a.thread);opened.add(threadId)
    })().finally(()=>loading.delete(threadId)))
    await loading.get(threadId)
  }
  function begin(id,turn){
    if(running.get(id)===turn.id)return
    monitor.handled(id,turn.id)
    const m=pending.get(id)
    pending.delete(id);running.set(id,turn.id)
    remote().turnBegin(id,m?{rpcId:m.rpcId,text:m.text}:{trigger:'goal'})
  }
  function drain(id){
    const next=queues.get(id)?.shift()
    if(!next)schedule(id)
    if(next)void start(id,next).catch(()=>{remote().turnBegin(id,{rpcId:next.rpcId,text:next.text});remote().turnEnd(id,{kind:'error',error:'Codex 无法启动排队任务'});drain(id)})
  }
  async function start(id,m){
    pending.set(id,m)
    try{
      const p=choices(id)
      const sandboxPolicy=p.permission==='workspace-write'
        ?{type:'workspaceWrite',writableRoots:[],networkAccess:false,excludeTmpdirEnvVar:true,excludeSlashTmp:true}
        :{type:'readOnly',networkAccess:false}
      const text=styles[p.style]?styles[p.style]+'\n\n'+m.text:m.text
      const {turn}=await call('turn/start',{threadId:id,input:[{type:'text',text,text_elements:[]}],
        sandboxPolicy,approvalPolicy:'on-request',model:p.model,effort:p.reasoningEffort})
      if(pending.get(id)===m)begin(id,turn)
    }catch(e){pending.delete(id);schedule(id);throw e}
  }
  api.event=(method,p)=>{
    const id=p.threadId, r=remote()
    if(!r||r.stopped||!id)return
    if(method==='turn/started')begin(id,p.turn)
    if(method==='thread/name/updated')r.title(id,p.threadName)
    if(method==='thread/tokenUsage/updated')usage.set(id,p.tokenUsage)
    if(method==='thread/goal/updated'||method==='thread/goal/cleared')r.ingest(id,{type:'goal/change',data:goalView(p.goal)||{operation:'clear'}})
    if(method==='item/started' && ['commandExecution','mcpToolCall','fileChange'].includes(p.item.type))r.activity(id,p.item.tool||p.item.type)
    if(method==='item/completed'){
      for(const ev of itemEvents(p.item))r.ingest(id,ev)
      if(p.item.type==='agentMessage'&&p.item.phase!=='commentary')r.output(id,p.item.text)
    }
    if(method==='turn/completed'&&running.get(id)===p.turn.id){
      monitor.handled(id,p.turn.id)
      running.delete(id)
      r.turnEnd(id,{kind:kind(p.turn.status),error:p.turn.error?.message||''})
      r.sessionStatus(id,false);drain(id)
    }
  }
  api.request=async(method,p)=>{
    const id=p.threadId
    const ask=async req=>{
      if(!running.has(id))return {}
      const h=remote().uiAsk(id,{reqId:randomUUID(),...req})
      if(!h)return {}
      let timer
      const timeout=new Promise(resolve=>{timer=setTimeout(()=>resolve({}),300000)})
      try{return await Promise.race([h.answer,timeout])||{}}finally{clearTimeout(timer);h.done()}
    }
    if(method==='item/commandExecution/requestApproval'||method==='item/fileChange/requestApproval'){
      const a=await ask({kind:'confirm',title:p.reason||'允许本次操作？',message:p.command||p.grantRoot||'修改文件'})
      return {decision:a.confirmed===true?'accept':'decline'}
    }
    if(method==='item/tool/requestUserInput'){
      const answers={}
      for(const q of p.questions){
        if(q.isSecret)continue
        const a=await ask({kind:'question',title:q.question,header:q.header,options:(q.options||[]).map(o=>o.label),descriptions:(q.options||[]).map(o=>o.description),allowText:true,multi:false})
        answers[q.id]={answers:a.values||[a.value].filter(Boolean)}
      }
      return {answers}
    }
    if(method==='item/permissions/requestApproval')return {permissions:{},scope:'turn'}
    throw Error('Unsupported request')
  }

  const monitor=notifications(call,(t,text)=>remote().desktopResult(info(t),text))
  const host={
    releaseIdle(id){schedule(id,0)},
    async phoneLocal(id){
      try{
        await load(id)
        return true
      }catch(e){
        if(e.message==='Codex RPC -32600 thread '+id+' already has an active writer'||e.code==='THREAD_BUSY')return false
        throw e
      }
    },
    enqueuePhone(threadId,text,clientUserMessageId){
      return call('thread/queue/add',{threadId,clientUserMessageId,input:[{type:'text',text,text_elements:[]}]})
    },
    phoneQueue(threadId){return call('thread/queue/list',{threadId})},
    follow:monitor.follow,
    poll:monitor.poll,
    get noticesEnabled(){return monitor.enabled},
    async listSessions(){
      let cursor,rows=[]
      do{
        const data=await call('thread/list',{currentAccountOnly:true,limit:100,archived:false,sortKey:'updated_at',sourceKinds:['cli','vscode','appServer','exec'],cursor})
        rows.push(...data.data);cursor=data.nextCursor
      }while(cursor&&rows.length<1000)
      const found=new Set(rows.map(t=>t.id))
      for(const id of opened)if(!found.has(id)&&sessions.has(id))rows.push(sessions.get(id))
      return rows.map(t=>info(remember(t)))
    },
    async workspaces(){
      const map=new Map()
      for(const t of [{cwd:root},...sessions.values()]){
        if(!t.cwd)continue
        if(!map.has(t.cwd))map.set(t.cwd,{id:t.cwd,path:t.cwd,title:path.basename(t.cwd)||t.cwd,sessionIds:[]})
        if(t.id)map.get(t.cwd).sessionIds.push(t.id)
      }
      return {items:[...map.values()],archived:new Set(),pinned:[]}
    },
    async createSession({workspaceId,cwd,agentPreset}={}){
      const dir=workspaceId||cwd||root
      if(!fs.statSync(dir).isDirectory())throw Error('工作区不存在')
      const a=await call('thread/start',{cwd:dir,sandbox:'read-only',approvalPolicy:'on-request'})
      const t=remember(a.thread);opened.add(t.id)
      Object.assign(choices(t.id),{model:a.model,reasoningEffort:a.reasoningEffort,style:agentPreset||'standard'})
      return t.id
    },
    async prompt(id,rpcId,text,mode){
      await load(id)
      if(mode==='steer'){
        if(!running.has(id))throw Error('没有可插话的本机任务')
        await call('turn/steer',{threadId:id,expectedTurnId:running.get(id),input:[{type:'text',text,text_elements:[]}]})
        remote().turnMerge(id,rpcId);return
      }
      if(running.has(id)||pending.has(id)){
        if(!queues.has(id))queues.set(id,[])
        queues.get(id).push({rpcId,text});return
      }
      await start(id,{rpcId,text})
    },
    async cancel(threadId){
      const turnId=running.get(threadId)
      if(!turnId)throw Error('请在原窗口停止该任务')
      await call('turn/interrupt',{threadId,turnId})
    },
    async projections(threadId){
      const t=await read(threadId).catch(()=>sessions.get(threadId))
      if(!t)return null
      const p=choices(threadId), u=usage.get(threadId)
      const g=await call('thread/goal/get',{threadId}).catch(()=>null)
      return {title:t.name||t.preview?.slice(0,64),workingDirectory:t.cwd,permissions:{currentValue:p.permission},
        agentPreset:p.style,sessionListMetadata:{blank:!t.preview&&!t.turns?.length&&!running.has(threadId)},
        goal:goalView(g?.goal),contextPressure:{contextWindow:u?.modelContextWindow,pressureTokens:u?.last?.totalTokens},
        modelSelection:{next:{provider:t.modelProvider||'openai',model:p.model||t.model,reasoningEffort:p.reasoningEffort||t.reasoningEffort}}}
    },
    async modelCatalog(){
      const {data}=await call('model/list',{limit:100})
      const def=data.find(m=>m.isDefault)||data[0]
      return {default:{provider:'openai',model:def?.model,reasoningEffort:def?.defaultReasoningEffort},
        groups:[{id:'openai',models:data.map(m=>({id:m.model,name:m.displayName,reasoning:{efforts:m.supportedReasoningEfforts.map(x=>({id:x.reasoningEffort})),defaultEffort:m.defaultReasoningEffort}}))}]}
    },
    async selectModel(id,sel){Object.assign(choices(id),{reasoningEffort:undefined},sel);return sel},
    async compact(threadId){await load(threadId);await call('thread/compact/start',{threadId});return success},
    async snapshot(id){return events((await read(id,true)).turns||[])},
    async permissionCatalog(){return [{value:'read-only',name:'只读'},...(allowWrite?[{value:'workspace-write',name:'工作区写入'}]:[])]},
    async setPermission(id,preset){
      if(!(await host.permissionCatalog()).some(x=>x.value===preset))throw Error('超出本地权限设置')
      choices(id).permission=preset;return success
    },
    async presetCatalog(){return Object.keys(styles).map(id=>({id,isDefault:id==='standard'}))},
    async selectPreset(id,preset){
      if(!(await host.projections(id))?.sessionListMetadata?.blank)throw Error('This session has already started')
      choices(id).style=preset
    },
    async goal(threadId,args=''){
      if(!args){const {goal}=await call('thread/goal/get',{threadId});return {...success,text:goal?.status==='active'?'Activation: armed':''}}
      await load(threadId)
      if(args==='clear')await call('thread/goal/clear',{threadId})
      else{
        const patch=args==='pause'?{status:'paused'}:args==='resume'?{status:'active'}:args.startsWith('edit ')?{objective:args.slice(5)}:{objective:args,status:'active'}
        await call('thread/goal/set',{threadId,origin:'user',...patch})
      }
      return success
    }
  }
  return host
}
