import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'

export const CANCEL_FILE='cancel-requests.json'
export const DEFAULT_CANCEL_TTL_MS=5*60*1000

export function defaultDataDir(env=process.env){
  return env.WECOM_DATA_DIR||path.join(env.LOCALAPPDATA||path.join(os.homedir(),'AppData','Local'),'AntigravityWeCom')
}

export function cancelFilePath(dataDir=defaultDataDir()){
  return path.join(dataDir,CANCEL_FILE)
}

function readEntries(file,now=Date.now()){
  try{
    const raw=JSON.parse(fs.readFileSync(file,'utf8'))
    if(!raw||typeof raw!=='object')return {}
    const out={}
    for(const [id,entry] of Object.entries(raw)){
      const expiresAt=Number(entry?.expiresAt??entry)
      if(Number.isFinite(expiresAt)&&expiresAt>now){
        out[id]={
          requestedAt:Number(entry?.requestedAt||now),
          expiresAt,
          reason:typeof entry?.reason==='string'?entry.reason:'已从企业微信取消当前任务，请立即停止后续操作并简要汇报已完成进度。'
        }
      }
    }
    return out
  }catch{
    return {}
  }
}

function writeEntries(file,entries){
  fs.mkdirSync(path.dirname(file),{recursive:true})
  const tmp=`${file}.${crypto.randomUUID()}`
  try{
    fs.writeFileSync(tmp,JSON.stringify(entries,null,2)+'\n',{encoding:'utf8',flag:'wx'})
    fs.renameSync(tmp,file)
  }finally{
    fs.rmSync(tmp,{force:true})
  }
}

/**
 * Mark a conversation as cancelled so the PreToolUse hook blocks further tool calls.
 */
export function requestCancel(file,conversationId,{ttlMs=DEFAULT_CANCEL_TTL_MS,reason,now=Date.now()}={}){
  if(!conversationId)return null
  const entries=readEntries(file,now)
  const record={
    requestedAt:now,
    expiresAt:now+ttlMs,
    reason:reason||'已从企业微信取消当前任务，请立即停止后续操作并简要汇报已完成进度。'
  }
  entries[conversationId]=record
  writeEntries(file,entries)
  return record
}

/**
 * Return the active cancel record for a conversation, or null if none is active.
 */
export function getCancel(file,conversationId,now=Date.now()){
  if(!conversationId)return null
  const entries=readEntries(file,now)
  return entries[conversationId]||null
}

/**
 * Clear any active cancel marker for a conversation (e.g. when a new user prompt starts).
 */
export function clearCancel(file,conversationId,now=Date.now()){
  if(!conversationId)return
  const entries=readEntries(file,now)
  if(!(conversationId in entries))return
  delete entries[conversationId]
  writeEntries(file,entries)
}
