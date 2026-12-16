import qr from './lib/qr.cjs'
import {createQrAuth,QR_POLL_MS} from './lib/core/qr-auth.mjs'
import {setTimeout as wait} from 'node:timers/promises'
import {spawnSync} from 'node:child_process'

// Communicate only over the private pipe from the Windows setup dialog.
if (process.stdout.isTTY||process.env.WECOM_SETUP_PIPE!=='1') process.exit(1)
try {
  const auth=createQrAuth({source:'wecom-remote'})
  const ticket=await auth.start()
  const png=await qr.toBuffer(ticket.authUrl,{width:360,margin:4,errorCorrectionLevel:'M'})
  console.log(png.toString('base64'))
  let errors=0
  while(Date.now()<ticket.expiresAt){
    await wait(QR_POLL_MS)
    let result
    try{result=await auth.poll(ticket.scode); errors=0}
    catch{if(++errors>=3)throw Error();continue}
    if(result.status==='waiting')continue
    if(result.status!=='success')throw Error()
    const encrypted=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',
      "$ErrorActionPreference='Stop';Import-Module ($PSHOME+'\\Modules\\Microsoft.PowerShell.Security\\Microsoft.PowerShell.Security.psd1');$s=ConvertTo-SecureString -String ([Console]::In.ReadToEnd()) -AsPlainText -Force;try{ConvertFrom-SecureString $s}finally{$s.Dispose()}"],
      {input:result.secret,windowsHide:true,encoding:'utf8',timeout:15000})
    if(encrypted.status!==0||!/^[a-f0-9]+$/i.test(encrypted.stdout.trim()))throw Error()
    console.log(JSON.stringify({botId:result.botId,encrypted:encrypted.stdout.trim()}))
    break
  }
}catch{process.exitCode=1}
