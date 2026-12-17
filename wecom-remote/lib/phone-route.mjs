import {DatabaseSync} from 'node:sqlite'
import {createHash, randomUUID} from 'node:crypto'
import {join} from 'node:path'
import {existsSync} from 'node:fs'

const hash=parts=>createHash('sha256').update(JSON.stringify(parts)).digest('hex')
export function phoneRoutes(dir,config,host){
  const owner=()=>config.botId&&config.ownerUserId?hash([config.botId,config.ownerUserId]):null
  function source(id){
    const file=join(dir,'phone-branches.sqlite')
    if(!id||!owner()||!existsSync(file))return id
    const db=new DatabaseSync(file,{readOnly:true})
    try{return db.prepare('SELECT source FROM branches WHERE owner=? AND mobile=?').get(owner(),id)?.source||id}
    finally{db.close()}
  }
  // Claim the inbound message before submitting. Never retry an ambiguous RPC.
  function claim(key){
    const db=new DatabaseSync(join(dir,'native-delivery.sqlite'))
    try{
      db.exec('CREATE TABLE IF NOT EXISTS receipts(key TEXT PRIMARY KEY, created INTEGER NOT NULL)')
      db.prepare('DELETE FROM receipts WHERE created < ?').run(Date.now()-7*86400000)
      return db.prepare('INSERT OR IGNORE INTO receipts VALUES(?,?)').run(key,Date.now()).changes===1
    }finally{db.close()}
  }
  return {
    source,
    async submit(id,text,msg){
      const scope=owner()
      if(!scope)throw Error('请先完成企业微信配对')
      const key=msg?hash([scope,msg]):null
      if(key&&existsSync(join(dir,'native-delivery.sqlite'))){
        const db=new DatabaseSync(join(dir,'native-delivery.sqlite'))
        try{if(db.prepare('SELECT 1 FROM receipts WHERE key=?').get(key))return '重复消息，未再次投递。请查看原会话。'}
        finally{db.close()}
      }
      if(await host.phoneLocal(id))return null
      if(scope!==owner())throw Error('配对已变化，未投递')
      if(key&&!claim(key))return '重复消息，未再次投递。请查看原会话。'
      const token=randomUUID()
      try{
        const result=await host.enqueuePhone(id,text,token)
        if(!result?.queuedSubmission?.id||result.queuedSubmission.clientUserMessageId!==token)throw Error()
        return '已加入原会话 '+id.slice(0,8)+' 的原生队列，按电脑端会话权限执行。'
      }catch(e){
        if(/^Codex RPC /.test(e?.message||''))throw Error('原生队列拒绝了请求，未切换会话。请检查 Desktop 和 Codex 版本。')
        return '入队结果未确认，未自动重发。请先查看原会话和队列状态，避免重复执行。'
      }
    },
    async describe(id){
      if(!id)return '请先选择会话。'
      const prefix='当前会话 '+id.slice(0,8)+'。'
      try{
        const {data}=await host.phoneQueue(id)
        return prefix+'原生队列待处理 '+data.length+' 条。处理中和已完成的消息不计入队列。'
      }catch{return prefix+'暂时无法查询原生队列。'}
    }
  }
}
