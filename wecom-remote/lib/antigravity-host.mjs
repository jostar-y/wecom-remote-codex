import path from 'node:path'
import fs from 'node:fs'
import {antigravityNotifications} from './antigravity-notifications.mjs'
import {readTranscript,extractTurns,transcriptEvents,latestUsage} from './antigravity-transcript.mjs'
import {cancelFilePath,requestCancel,clearCancel} from './antigravity-cancel.mjs'

const success={kind:'success',text:''}
const styles={
  standard:'',
  minimal:'Answer concisely. Minimize unnecessary tool calls.',
  cordis:'Act as a creative collaborator. Explore original solutions.',
  ptc:'Plan complex work and use small, verifiable programs to solve it when appropriate.'
}

const DEFAULT_MODELS=[
  {id:'flash',name:'Gemini Flash (Default)',reasoning:{efforts:[],defaultEffort:''}},
  {id:'flash_lite',name:'Gemini Flash Lite',reasoning:{efforts:[],defaultEffort:''}},
  {id:'pro',name:'Gemini Pro',reasoning:{efforts:[],defaultEffort:''}}
]

const delay=ms=>new Promise(r=>setTimeout(r,ms))

/**
 * Create a WeCom Remote host adapter backed by Antigravity ConversationService,
 * agentapi send-message, and local transcript.jsonl files.
 */
export function antigravityAdapter(client,root,remote,{
  allowWrite=false,
  dataDir,
  cancelFile,
  projectNames={},
  pollIntervalMs=1200,
  turnTimeoutMs=10*60*1000,
  idleGraceMs=8000
}={}){
  const appDataDir=client.config.appDataDir
  const defaultProjectId=client.config.projectId||''
  const activeCancelFile=cancelFile||cancelFilePath(dataDir)
  const nameMap=projectNames&&typeof projectNames==='object'?projectNames:{}
  const projectLabel=pid=>{
    if(!pid)return ''
    if(nameMap[pid])return String(nameMap[pid]).trim()
    const short=pid.slice(0,8)
    if(nameMap[short])return String(nameMap[short]).trim()
    if(resolvedProjectNames.has(pid))return resolvedProjectNames.get(pid)
    return ''
  }
  const resolvedProjectNames=new Map()
  const resolvingProjects=new Set()

  function parseWorkspaceLabel(rawJson){
    try{
      const parsed=JSON.parse(rawJson)
      const meta=parsed?.response?.conversationMetadata?.metadata
      const uri=meta?.workspaces?.[0]?.workspaceFolderAbsoluteUri||meta?.workspaceUris?.[0]||''
      if(!uri)return ''
      const decoded=decodeURIComponent(String(uri)).replace(/^file:\/\/\//i,'').replace(/[\\/]+$/,'')
      const base=path.basename(decoded).replace(/\.git$/i,'')
      return base||''
    }catch{
      return ''
    }
  }

  async function resolveProjectNames(rows){
    if(typeof client.getConversationMetadata!=='function')return
    const pendingByProject=[]
    const seen=new Set()
    for(const c of rows){
      const pid=c?.metadata?.projectId
      if(!pid||pid==='outside-of-project'||seen.has(pid)||projectLabel(pid)||resolvingProjects.has(pid))continue
      seen.add(pid)
      pendingByProject.push([pid,c.id])
    }
    await Promise.all(pendingByProject.map(async([pid,cid])=>{
      resolvingProjects.add(pid)
      try{
        const res=await client.getConversationMetadata(cid)
        const label=parseWorkspaceLabel(res?.stdout||'')
        if(label)resolvedProjectNames.set(pid,label)
      }catch{
        // Leave fallback UUID prefix when metadata lookup fails.
      }finally{
        resolvingProjects.delete(pid)
      }
    }))
  }
  const sessions=new Map()
  const running=new Map()
  const pending=new Map()
  const queues=new Map()
  const prefs=new Map()
  let closed=false

  const choices=id=>{
    if(!prefs.has(id))prefs.set(id,{permission:'read-only',style:'standard',model:undefined})
    return prefs.get(id)
  }

  function convTitle(c){
    const title=c.annotations?.title||c.state?.summary||''
    return String(title).trim().slice(0,64)
  }

  function convUpdatedAt(c){
    const ms=Date.parse(c.state?.updateTime||c.metadata?.createTime||'')
    return Number.isFinite(ms)?ms:Date.now()
  }

  function convWorkspace(c){
    return c.metadata?.projectId||defaultProjectId||root
  }

  function toInfo(c){
    const runState=c.state?.runState||'RUN_STATE_IDLE'
    const title=convTitle(c)
    return {
      sessionId:c.id,
      cwd:convWorkspace(c),
      updatedAt:convUpdatedAt(c),
      agentAvailable:true,
      running:running.has(c.id)||runState==='RUN_STATE_RUNNING',
      blank:!c.state?.summary&&!c.annotations?.title,
      title,
      prompts:c.state?.summary?[String(c.state.summary)]:[],
      sub:Boolean(c.metadata?.parentConversationId)
    }
  }

  function remember(c){
    if(c?.id)sessions.set(c.id,c)
    return c
  }

  const monitor=antigravityNotifications(
    client,
    appDataDir,
    (info,text)=>remote().desktopResult(info,text),
    {toInfo}
  )

  function drain(id){
    if(closed)return
    const next=queues.get(id)?.shift()
    if(!next)return
    void startTurn(id,next).catch(e=>{
      const r=remote()
      if(r&&!r.stopped){
        r.turnBegin(id,{rpcId:next.rpcId,text:next.text})
        r.turnEnd(id,{kind:'error',error:String(e?.message||'Antigravity 无法启动排队任务')})
        r.sessionStatus(id,false)
      }
      drain(id)
    })
  }

  async function watchTurn(id,token,baselineStep,sentAt){
    const r=remote()
    const seenTools=new Set()
    let sawRunning=false
    let idleWithoutNewStepSince=0
    const deadline=Date.now()+turnTimeoutMs

    while(!closed&&running.get(id)===token){
      if(Date.now()>deadline){
        running.delete(id)
        if(r&&!r.stopped){
          r.turnEnd(id,{kind:'error',error:'等待 Antigravity 回复超时，请在桌面端查看该会话状态。'})
          r.sessionStatus(id,false)
        }
        drain(id)
        return
      }

      await delay(pollIntervalMs)
      if(closed||running.get(id)!==token)return

      let conv
      try{
        conv=remember(await client.getConversation(id))
      }catch{
        continue
      }

      const runState=conv?.state?.runState||'RUN_STATE_IDLE'
      if(runState==='RUN_STATE_RUNNING')sawRunning=true

      const steps=await readTranscript(appDataDir,id)
      const newSteps=steps.filter(s=>Number(s.step_index??-1)>baselineStep)
      if(newSteps.length)sawRunning=true

      for(const s of newSteps){
        if(s.type==='PLANNER_RESPONSE'&&Array.isArray(s.tool_calls)){
          for(const tc of s.tool_calls){
            const key=`${s.step_index}:${tc?.name}`
            if(tc?.name&&!seenTools.has(key)){
              seenTools.add(key)
              r?.activity(id,tc.name)
            }
          }
        }
      }

      if(runState==='RUN_STATE_IDLE'){
        const turns=extractTurns(steps)
        const latest=turns.at(-1)
        const hasNewReply=latest&&latest.endStep>baselineStep&&latest.finalText
        if(hasNewReply){
          monitor.handled(id,latest.id)
          running.delete(id)
          if(r&&!r.stopped){
            r.ingest(id,{type:'assistant/message',time:latest.endedAt,data:{message:{content:[{type:'text',text:latest.finalText}]}}})
            r.output(id,latest.finalText)
            r.turnEnd(id,{kind:'completed',error:''})
            r.sessionStatus(id,false)
          }
          drain(id)
          return
        }
        if(sawRunning){
          // Conversation ran and finished without a textual assistant message.
          if(latest)monitor.handled(id,latest.id)
          running.delete(id)
          if(r&&!r.stopped){
            r.turnEnd(id,{kind:'completed',error:''})
            r.sessionStatus(id,false)
          }
          drain(id)
          return
        }
        if(!idleWithoutNewStepSince)idleWithoutNewStepSince=Date.now()
        if(Date.now()-idleWithoutNewStepSince>idleGraceMs&&Date.now()-sentAt>idleGraceMs){
          // Fallback: submit succeeded but transcript hasn't shown progress yet — keep watching briefly only up to grace.
          running.delete(id)
          if(r&&!r.stopped){
            r.turnEnd(id,{kind:'completed',error:''})
            r.sessionStatus(id,false)
          }
          drain(id)
          return
        }
      }else if(runState==='RUN_STATE_CANCELLING'){
        running.delete(id)
        if(r&&!r.stopped){
          r.turnEnd(id,{kind:'aborted',error:'已在 Antigravity 中取消'})
          r.sessionStatus(id,false)
        }
        drain(id)
        return
      }else{
        idleWithoutNewStepSince=0
      }
    }
  }

  async function startTurn(id,m){
    pending.set(id,m)
    try{
      clearCancel(activeCancelFile,id)
      const p=choices(id)
      const text=styles[p.style]?styles[p.style]+'\n\n'+m.text:m.text
      const beforeSteps=await readTranscript(appDataDir,id)
      const baselineStep=beforeSteps.reduce((max,s)=>Math.max(max,Number(s.step_index??-1)),-1)
      const sentAt=Date.now()

      await client.sendMessage(id,text,{
        model:p.model,
        asUser:false,
        cwd:fs.existsSync(root)?root:undefined
      })

      const token=m.rpcId||`turn-${sentAt}`
      pending.delete(id)
      running.set(id,token)
      const r=remote()
      if(r&&!r.stopped)r.turnBegin(id,{rpcId:m.rpcId,text:m.text})
      void watchTurn(id,token,baselineStep,sentAt)
    }catch(e){
      pending.delete(id)
      throw e
    }
  }

  const host={
    releaseIdle(){},
    follow:monitor.follow,
    poll:monitor.poll,
    get noticesEnabled(){return monitor.enabled},
    close(){
      closed=true
      running.clear()
      pending.clear()
      queues.clear()
    },
    async listSessions(){
      const rows=await client.listAllConversations({includeArchived:false,limit:500})
      await resolveProjectNames(rows)
      return rows.map(c=>toInfo(remember(c)))
    },
    async workspaces(){
      const map=new Map()
      if(defaultProjectId){
        map.set(defaultProjectId,{id:defaultProjectId,path:root||defaultProjectId,title:projectLabel(defaultProjectId)||(root?path.basename(root)||defaultProjectId:defaultProjectId.slice(0,8)),sessionIds:[]})
      }else if(root){
        map.set(root,{id:root,path:root,title:path.basename(root)||root,sessionIds:[]})
      }
      for(const c of sessions.values()){
        const pid=c.metadata?.projectId||'outside-of-project'
        if(!map.has(pid)){
          const mapped=projectLabel(pid)
          const title=mapped||(pid==='outside-of-project'?'Outside Project':pid.slice(0,8))
          map.set(pid,{id:pid,path:pid,title,sessionIds:[]})
        }
        map.get(pid).sessionIds.push(c.id)
      }
      return {items:[...map.values()],archived:new Set(),pinned:[]}
    },
    async createSession({workspaceId,cwd,agentPreset}={}){
      const pid=workspaceId&&workspaceId!==root?workspaceId:(defaultProjectId||undefined)
      const conv=remember(await client.createConversation({
        projectId:pid&&pid!=='outside-of-project'?pid:undefined,
        model:'flash',
        tags:['wecom']
      }))
      Object.assign(choices(conv.id),{model:'flash',style:agentPreset||'standard'})
      return conv.id
    },
    async prompt(id,rpcId,text,mode){
      if(mode==='steer'){
        // Antigravity agentapi delivers follow-up messages directly without separate steer RPC.
        const p=choices(id)
        const body=styles[p.style]?styles[p.style]+'\n\n'+text:text
        await client.sendMessage(id,body,{model:p.model,asUser:false,cwd:fs.existsSync(root)?root:undefined})
        remote()?.turnMerge?.(id,rpcId)
        return
      }
      if(running.has(id)||pending.has(id)){
        if(!queues.has(id))queues.set(id,[])
        queues.get(id).push({rpcId,text})
        return
      }
      await startTurn(id,{rpcId,text})
    },
    async cancel(id){
      if(!id)throw Error('请先选择要取消的会话')
      requestCancel(activeCancelFile,id)
      const dropped=queues.get(id)?.length||0
      queues.delete(id)
      const wasActive=running.delete(id)
      pending.delete(id)
      const r=remote()
      if(wasActive&&r&&!r.stopped){
        r.turnEnd(id,{kind:'aborted',error:'已从企业微信取消当前任务（如需立即拦截后续工具调用，请配置 cancel-hook.mjs）'})
        r.sessionStatus(id,false)
      }
      return {kind:'success',text:dropped?`已取消当前任务并清空 ${dropped} 条排队消息`:'已发送取消标记'}
    },
    async unarchive(id){
      remember(await client.updateConversation(id,{archived:false}))
    },
    async projections(id){
      const c=await client.getConversation(id).then(remember).catch(()=>sessions.get(id))
      if(!c)return null
      const p=choices(id)
      const steps=await readTranscript(appDataDir,id)
      const u=latestUsage(steps)
      return {
        title:convTitle(c),
        workingDirectory:convWorkspace(c),
        permissions:{currentValue:p.permission},
        agentPreset:p.style,
        sessionListMetadata:{blank:!steps.length&&!running.has(id)},
        goal:null,
        contextPressure:{contextWindow:undefined,pressureTokens:u?.totalTokens},
        modelSelection:{next:{provider:'antigravity',model:p.model||'flash',reasoningEffort:''}}
      }
    },
    async modelCatalog(){
      return {
        default:{provider:'antigravity',model:'flash',reasoningEffort:''},
        groups:[{id:'antigravity',models:DEFAULT_MODELS}]
      }
    },
    async selectModel(id,sel){
      Object.assign(choices(id),{model:sel.model})
      return sel
    },
    async compact(){
      return {kind:'error',text:'Antigravity 桥接暂不支持远程压缩上下文，请在桌面端使用 /compact'}
    },
    async snapshot(id){
      const c=await client.getConversation(id).then(remember).catch(()=>sessions.get(id))
      const steps=await readTranscript(appDataDir,id)
      return transcriptEvents(steps,c?.state?.runState||'RUN_STATE_IDLE')
    },
    async permissionCatalog(){
      return [{value:'read-only',name:'只读'},...(allowWrite?[{value:'workspace-write',name:'工作区写入'}]:[])]
    },
    async setPermission(id,preset){
      if(!(await host.permissionCatalog()).some(x=>x.value===preset))throw Error('超出本地权限设置')
      choices(id).permission=preset
      return success
    },
    async presetCatalog(){
      return Object.keys(styles).map(id=>({id,isDefault:id==='standard'}))
    },
    async selectPreset(id,preset){
      if(!(await host.projections(id))?.sessionListMetadata?.blank)throw Error('This session has already started')
      choices(id).style=preset
    }
  }
  return host
}
