import {cancelFilePath,getCancel} from './lib/antigravity-cancel.mjs'

async function readStdin(){
  const chunks=[]
  for await (const chunk of process.stdin)chunks.push(chunk)
  return Buffer.concat(chunks).toString('utf8')
}

async function main(){
  let payload={}
  try{
    const text=(await readStdin()).trim()
    if(text)payload=JSON.parse(text)
  }catch{
    process.stdout.write(JSON.stringify({decision:'allow'})+'\n')
    return
  }

  const conversationId=String(payload.conversationId||payload.conversation_id||process.env.ANTIGRAVITY_CONVERSATION_ID||'').trim()
  const file=process.env.WECOM_CANCEL_FILE||cancelFilePath()
  const cancel=getCancel(file,conversationId)
  if(cancel){
    process.stdout.write(JSON.stringify({decision:'deny',reason:cancel.reason})+'\n')
    return
  }
  process.stdout.write(JSON.stringify({decision:'allow'})+'\n')
}

main().catch(()=>{
  process.stdout.write(JSON.stringify({decision:'allow'})+'\n')
})
