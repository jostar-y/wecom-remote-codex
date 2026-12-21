import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'

/**
 * Return the path to a conversation's compact transcript.jsonl file.
 */
export function transcriptPath(appDataDir,conversationId){
  return path.join(appDataDir,'brain',conversationId,'.system_generated','logs','transcript.jsonl')
}

/**
 * Extract user-visible text from an Antigravity USER_INPUT step.
 * Falls back to raw content when <USER_REQUEST> wrapper tags are absent.
 */
export function extractUserText(content){
  const raw=String(content||'')
  const match=raw.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/)
  return (match?match[1]:raw).trim()
}

function parseTimeMs(iso){
  if(!iso)return 0
  const ms=Date.parse(iso)
  return Number.isFinite(ms)?ms:0
}

/**
 * Parse JSONL text into structured transcript step records.
 */
export function parseTranscript(text){
  const steps=[]
  for(const line of String(text||'').split(/\r?\n/)){
    const trimmed=line.trim()
    if(!trimmed)continue
    try{
      const step=JSON.parse(trimmed)
      if(step&&typeof step==='object')steps.push(step)
    }catch{
      // Skip partially written trailing line during live polling.
    }
  }
  return steps
}

export function readTranscriptSync(appDataDir,conversationId){
  try{
    return parseTranscript(fs.readFileSync(transcriptPath(appDataDir,conversationId),'utf8'))
  }catch{
    return []
  }
}

export async function readTranscript(appDataDir,conversationId){
  try{
    return parseTranscript(await fsp.readFile(transcriptPath(appDataDir,conversationId),'utf8'))
  }catch{
    return []
  }
}

export async function transcriptStat(appDataDir,conversationId){
  try{
    return await fsp.stat(transcriptPath(appDataDir,conversationId))
  }catch{
    return null
  }
}

/**
 * Group transcript steps into logical user->assistant turns.
 * Each turn includes step index bounds, user text, tool calls, and the final assistant text.
 */
export function extractTurns(steps){
  const turns=[]
  let current=null
  for(const s of steps){
    const at=parseTimeMs(s.created_at)
    if(s.type==='USER_INPUT'&&s.source==='USER_EXPLICIT'){
      if(current)turns.push(current)
      current={
        id:String(s.step_index??turns.length),
        startStep:Number(s.step_index??0),
        endStep:Number(s.step_index??0),
        startedAt:at,
        endedAt:at,
        prompt:extractUserText(s.content),
        toolCalls:[],
        assistantMessages:[],
        finalText:'',
        model:null,
        usage:null
      }
      continue
    }
    if(s.type==='PLANNER_RESPONSE'){
      if(!current){
        current={
          id:String(s.step_index??turns.length),
          startStep:Number(s.step_index??0),
          endStep:Number(s.step_index??0),
          startedAt:at,
          endedAt:at,
          prompt:'',
          toolCalls:[],
          assistantMessages:[],
          finalText:'',
          model:null,
          usage:null
        }
      }
      current.endStep=Number(s.step_index??current.endStep)
      if(at)current.endedAt=at
      if(s.model)current.model=s.model
      if(s.input_tokens!=null||s.output_tokens!=null){
        current.usage={
          inputTokens:Number(s.input_tokens||0),
          outputTokens:Number(s.output_tokens||0),
          cacheReadTokens:Number(s.cache_read_tokens||0),
          totalTokens:Number(s.input_tokens||0)+Number(s.output_tokens||0)+Number(s.cache_read_tokens||0)
        }
      }
      if(Array.isArray(s.tool_calls)){
        for(const tc of s.tool_calls){
          if(tc?.name)current.toolCalls.push({name:tc.name,args:tc.args||{}})
        }
      }
      const text=typeof s.content==='string'?s.content.trim():''
      if(text){
        current.assistantMessages.push(text)
        current.finalText=text
      }
    }
  }
  if(current)turns.push(current)
  return turns
}

/**
 * Convert transcript steps into normalized bridge events compatible with recap.mjs.
 */
export function transcriptEvents(steps,runState='RUN_STATE_IDLE'){
  const turns=extractTurns(steps)
  const out=[]
  turns.forEach((t,idx)=>{
    const isLast=idx===turns.length-1
    const inProgress=isLast&&runState==='RUN_STATE_RUNNING'
    out.push({type:'turn/start',time:t.startedAt})
    if(t.prompt){
      out.push({type:'user/message',time:t.startedAt,data:{source:{kind:'user'},content:[{type:'text',text:t.prompt}]}})
    }
    for(const tc of t.toolCalls){
      out.push({type:'tool/call',time:t.startedAt,data:{name:tc.name,arguments:tc.args}})
    }
    if(t.finalText){
      out.push({type:'assistant/message',time:t.endedAt,data:{message:{content:[{type:'text',text:t.finalText}]}}})
    }
    if(!inProgress){
      const kind=isLast&&runState==='RUN_STATE_CANCELLING'?'aborted':'completed'
      out.push({type:'turn/end',time:t.endedAt,data:{reason:{kind}}})
    }
  })
  return out.map((e,seq)=>({...e,seq}))
}

/**
 * Return the latest user prompt preview from transcript steps, if any.
 */
export function latestUsage(steps){
  const turns=extractTurns(steps)
  for(let i=turns.length-1;i>=0;i--){
    if(turns[i].usage)return turns[i].usage
  }
  return null
}
