import fs from 'node:fs'
import {spawn} from 'node:child_process'
import os from 'node:os'
import path from 'node:path'

export const RUNTIME_ENV_FILE='runtime-env.json'

export function readRuntimeEnv(dataDir){
  if(!dataDir)return {}
  try{
    const raw=JSON.parse(fs.readFileSync(path.join(dataDir,RUNTIME_ENV_FILE),'utf8'))
    return raw&&typeof raw==='object'?raw:{}
  }catch{
    return {}
  }
}

export function defaultAppDataDir(env=process.env){
  return env.ANTIGRAVITY_APP_DATA_DIR||path.join(os.homedir(),'.gemini','antigravity')
}

export function defaultAgentApiExe(env=process.env){
  if(env.ANTIGRAVITY_AGENTAPI_EXE)return env.ANTIGRAVITY_AGENTAPI_EXE
  const localAppData=env.LOCALAPPDATA||path.join(os.homedir(),'AppData','Local')
  return path.join(localAppData,'Programs','antigravity','resources','bin','language_server.exe')
}

/**
 * Resolve Antigravity runtime connection settings from explicit options and environment variables.
 */
export function resolveAntigravityConfig(opts={},env=process.env){
  const saved=readRuntimeEnv(opts.dataDir)
  const lsAddress=String(opts.lsAddress||env.ANTIGRAVITY_LS_ADDRESS||saved.lsAddress||'').trim()
  const csrfToken=String(opts.csrfToken||env.ANTIGRAVITY_CSRF_TOKEN||saved.csrfToken||'').trim()
  const appDataDir=opts.appDataDir||env.ANTIGRAVITY_APP_DATA_DIR||saved.appDataDir||defaultAppDataDir(env)
  const agentApiExe=opts.agentApiExe||env.ANTIGRAVITY_AGENTAPI_EXE||saved.agentApiExe||defaultAgentApiExe(env)
  const projectId=String(opts.projectId||env.ANTIGRAVITY_PROJECT_ID||saved.projectId||'').trim()
  return {lsAddress,csrfToken,appDataDir,agentApiExe,projectId}
}

/**
 * Create a client for Antigravity's documented ConversationService HTTP+JSON API
 * and agentapi CLI (new-conversation, send-message, get-conversation-metadata).
 */
export function createAntigravityClient(config={}){
  const cfg=resolveAntigravityConfig(config)
  if(!cfg.lsAddress)throw Error('Missing ANTIGRAVITY_LS_ADDRESS. Start the bridge from Antigravity or configure lsAddress.')
  if(!cfg.csrfToken)throw Error('Missing ANTIGRAVITY_CSRF_TOKEN. Start the bridge from Antigravity or configure csrfToken.')
  const baseUrl=`http://${cfg.lsAddress.replace(/^https?:\/\//,'').replace(/\/+$/,'')}`
  const fetchImpl=config.fetchImpl||globalThis.fetch
  const spawnImpl=config.spawnImpl||spawn
  const timeoutMs=config.timeoutMs??30000

  async function call(method,body={}){
    const controller=new AbortController()
    const timer=setTimeout(()=>controller.abort(),timeoutMs)
    timer.unref?.()
    try{
      const res=await fetchImpl(`${baseUrl}/product.v1.ConversationService/${method}`,{
        method:'POST',
        headers:{
          'Content-Type':'application/json',
          'Connect-Protocol-Version':'1',
          'x-antigravity-csrf-token':cfg.csrfToken
        },
        body:JSON.stringify(body),
        signal:controller.signal
      })
      const text=await res.text()
      let data={}
      if(text){
        try{data=JSON.parse(text)}catch{throw Error(`Antigravity ${method} returned invalid JSON (${res.status})`)}
      }
      if(!res.ok){
        const detail=data?.message||data?.error||text.slice(0,120)
        throw Error(`Antigravity RPC ${res.status} ${method}: ${detail}`)
      }
      return data
    }catch(e){
      if(e?.name==='AbortError')throw Error(`Antigravity ${method} timed out`)
      throw e
    }finally{
      clearTimeout(timer)
    }
  }

  function runAgentApi(args,cwd){
    return new Promise((resolve,reject)=>{
      const env={
        ...process.env,
        ANTIGRAVITY_LS_ADDRESS:cfg.lsAddress,
        ANTIGRAVITY_CSRF_TOKEN:cfg.csrfToken,
        ANTIGRAVITY_APP_DATA_DIR:cfg.appDataDir,
        ...(cfg.projectId?{ANTIGRAVITY_PROJECT_ID:cfg.projectId}:{})
      }
      let stdout='',stderr='',settled=false
      const child=spawnImpl(cfg.agentApiExe,['agentapi',...args],{
        cwd:cwd||undefined,
        env,
        windowsHide:true,
        stdio:['ignore','pipe','pipe']
      })
      const timer=setTimeout(()=>{
        if(settled)return
        settled=true
        try{child.kill()}catch{}
        reject(Error(`agentapi ${args[0]} timed out`))
      },timeoutMs)
      timer.unref?.()
      child.stdout?.on('data',chunk=>{stdout+=chunk.toString('utf8')})
      child.stderr?.on('data',chunk=>{stderr+=chunk.toString('utf8')})
      child.once('error',err=>{
        if(settled)return
        settled=true;clearTimeout(timer)
        reject(err)
      })
      child.once('close',code=>{
        if(settled)return
        settled=true;clearTimeout(timer)
        if(code===0)resolve({stdout:stdout.trim(),stderr:stderr.trim()})
        else reject(Error(`agentapi ${args[0]} exited with ${code}: ${(stderr||stdout).trim().slice(0,200)}`))
      })
    })
  }

  return {
    config:cfg,
    call,
    async listConversations({pageSize=50,pageToken,projectId,parentConversationId='',tags,includeArchived=false}={}){
      const body={pageSize,includeArchived}
      if(pageToken)body.pageToken=pageToken
      if(projectId)body.projectId=projectId
      if(parentConversationId!==undefined)body.parentConversationId=parentConversationId
      if(tags?.length)body.tags=tags
      return call('ListConversations',body)
    },
    async listAllConversations({includeArchived=false,limit=500,projectId}={}){
      const rows=[]
      let pageToken
      do{
        const page=await this.listConversations({pageSize:100,pageToken,includeArchived,projectId})
        rows.push(...(page.conversations||[]))
        pageToken=page.nextPageToken||null
      }while(pageToken&&rows.length<limit)
      return rows.slice(0,limit)
    },
    async getConversation(conversationId){
      const res=await call('GetConversation',{conversationId})
      return res.conversation||res
    },
    async createConversation({projectId,environmentId,title,tags,model,prompt}={}){
      const body={}
      const pid=projectId||cfg.projectId
      if(pid)body.projectId=pid
      if(pid&&environmentId)body.environmentId=environmentId
      if(title)body.title=title
      if(tags?.length)body.tags=tags
      if(model)body.model=model
      if(prompt?.length)body.prompt=prompt
      const res=await call('CreateConversation',body)
      return res.conversation||res
    },
    async updateConversation(conversationId,annotations={}){
      const res=await call('UpdateConversation',{conversationId,annotations})
      return res.conversation||res
    },
    async deleteConversation(conversationId){
      return call('DeleteConversation',{conversationId})
    },
    async sendMessage(conversationId,content,{model,title,asUser=false,cwd}={}){
      const args=['send-message']
      if(title)args.push(`--title=${title}`)
      if(asUser){
        args.push('--as-user')
        if(model)args.push(`--model=${model}`)
      }
      args.push(conversationId,content)
      return runAgentApi(args,cwd)
    },
    async getConversationMetadata(conversationId){
      return runAgentApi(['get-conversation-metadata',conversationId])
    }
  }
}
