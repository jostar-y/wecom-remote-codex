import {inbox,target} from './inbox.mjs'
const actions={
  wecom_get_pending:['pending','List tickets without message text'],
  wecom_queue_status:['status','Check this Desktop inbox'],
  wecom_claim_message:['claim','Claim one untrusted read-only question for this Desktop thread'],
  wecom_complete_message:['complete','Acknowledge a claimed question and erase its text']
}
const activeThreadId=process.env.ANTIGRAVITY_CONVERSATION_ID||process.env.CODEX_THREAD_ID
export const inboxTools=activeThreadId&&activeThreadId===target?Object.entries(actions).map(([name,[op,description]])=>({
  name,description,annotations:{readOnlyHint:['status','pending'].includes(op)},
  inputSchema:{type:'object',properties:op==='complete'?{receipt:{type:'string',format:'uuid'}}:{},required:op==='complete'?['receipt']:[],additionalProperties:false}
})):[]
export function inboxCall({name,arguments:args={}}){
  if(!inboxTools.some(tool=>tool.name===name))return
  try{
    const [op]=actions[name]
    if(!args||typeof args!=='object'||Object.keys(args).length!==(op==='complete'?1:0))throw Error('Invalid arguments')
    return {content:[{type:'text',text:JSON.stringify(inbox.run(op,args.receipt))}]}
  }catch(e){return {isError:true,content:[{type:'text',text:e.message}]}}
}
