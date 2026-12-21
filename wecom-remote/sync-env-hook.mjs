import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'

export const RUNTIME_ENV_FILE='runtime-env.json'

function defaultDataDir(env=process.env){
  return env.WECOM_DATA_DIR||path.join(env.LOCALAPPDATA||path.join(os.homedir(),'AppData','Local'),'AntigravityWeCom')
}

function writeAtomic(file,data){
  fs.mkdirSync(path.dirname(file),{recursive:true})
  const tmp=`${file}.${crypto.randomUUID()}`
  try{
    fs.writeFileSync(tmp,JSON.stringify(data,null,2)+'\n',{encoding:'utf8',flag:'wx'})
    fs.renameSync(tmp,file)
  }finally{
    fs.rmSync(tmp,{force:true})
  }
}

try{
  const lsAddress=String(process.env.ANTIGRAVITY_LS_ADDRESS||'').trim()
  const csrfToken=String(process.env.ANTIGRAVITY_CSRF_TOKEN||'').trim()
  if(lsAddress&&csrfToken){
    const file=path.join(defaultDataDir(),RUNTIME_ENV_FILE)
    writeAtomic(file,{
      lsAddress,
      csrfToken,
      agentApiExe:String(process.env.ANTIGRAVITY_AGENTAPI_EXE||'').trim(),
      appDataDir:String(process.env.ANTIGRAVITY_APP_DATA_DIR||'').trim(),
      projectId:String(process.env.ANTIGRAVITY_PROJECT_ID||'').trim(),
      updatedAt:new Date().toISOString()
    })
  }
}catch{
  // Never block Antigravity session startup on hook I/O errors.
}
process.stdout.write('{}\n')
