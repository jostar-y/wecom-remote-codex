import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import {cancelFilePath,getCancel,defaultDataDir} from './lib/antigravity-cancel.mjs'

function syncRuntimeEnvIfChanged(){
  try{
    const lsAddress=String(process.env.ANTIGRAVITY_LS_ADDRESS||'').trim()
    const csrfToken=String(process.env.ANTIGRAVITY_CSRF_TOKEN||'').trim()
    if(!lsAddress||!csrfToken)return
    const dataDir=defaultDataDir()
    const file=path.join(dataDir,'runtime-env.json')
    try{
      const prev=JSON.parse(fs.readFileSync(file,'utf8'))
      if(prev?.lsAddress===lsAddress&&prev?.csrfToken===csrfToken)return
    }catch{}
    fs.mkdirSync(dataDir,{recursive:true})
    const tmp=`${file}.${crypto.randomUUID()}`
    try{
      fs.writeFileSync(tmp,JSON.stringify({
        lsAddress,
        csrfToken,
        agentApiExe:String(process.env.ANTIGRAVITY_AGENTAPI_EXE||'').trim(),
        appDataDir:String(process.env.ANTIGRAVITY_APP_DATA_DIR||'').trim(),
        projectId:String(process.env.ANTIGRAVITY_PROJECT_ID||'').trim(),
        updatedAt:new Date().toISOString()
      },null,2)+'\n',{encoding:'utf8',flag:'wx'})
      fs.renameSync(tmp,file)
    }finally{
      fs.rmSync(tmp,{force:true})
    }
  }catch{}
}

async function readStdin(){
  const chunks=[]
  for await (const chunk of process.stdin)chunks.push(chunk)
  return Buffer.concat(chunks).toString('utf8')
}

async function main(){
  syncRuntimeEnvIfChanged()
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
