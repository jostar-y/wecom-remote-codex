// One private inbox for one Desktop thread. No client-supplied file paths or thread IDs.
import {DatabaseSync} from 'node:sqlite'
import {createHash, randomUUID} from 'node:crypto'
import {join} from 'node:path'
import {homedir} from 'node:os'
const configured=process.env.WECOM_HEARTBEAT_THREAD_ID||''
export const target=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(configured)?configured.toLowerCase():null
const root=process.env.WECOM_DATA_DIR||join(process.env.LOCALAPPDATA||join(homedir(),'AppData','Local'),'AntigravityWeCom')
export const file=join(root,'wecom-heartbeat-'+(target||'disabled')+'.sqlite')
export const idle='WECOM_HB_IDLE'
const digest=s=>createHash('sha256').update(s).digest('hex')
const minute=60000

export function queue(path=file, clock=Date.now){
  function transaction(fn){
    const db=new DatabaseSync(path)
    try{
      db.exec(`PRAGMA busy_timeout=3000; PRAGMA secure_delete=ON;
        CREATE TABLE IF NOT EXISTS tasks(
          id TEXT PRIMARY KEY, body TEXT NOT NULL, created INTEGER NOT NULL,
          status TEXT NOT NULL, receipt TEXT, claimed INTEGER, attempts INTEGER DEFAULT 0);
        CREATE TABLE IF NOT EXISTS state(k TEXT PRIMARY KEY,v TEXT);
        CREATE TABLE IF NOT EXISTS answers(id TEXT PRIMARY KEY,body TEXT NOT NULL,created INTEGER NOT NULL);
        BEGIN IMMEDIATE;`)
      const now=clock()
      db.prepare("DELETE FROM tasks WHERE created < ? AND status IN ('done','cancelled','expired')").run(now-24*60*minute)
      db.prepare("UPDATE tasks SET status=CASE WHEN attempts<3 THEN 'pending' ELSE 'expired' END,body=CASE WHEN attempts<3 THEN body ELSE '' END,receipt=NULL WHERE status='claimed' AND claimed < ?").run(now-15*minute)
      db.prepare("UPDATE tasks SET status='expired',body='',receipt=NULL WHERE status='pending' AND created < ?").run(now-60*minute)
      const result=fn(db,now)
      db.exec('COMMIT')
      return result
    }finally{db.close()}
  }
  const get=(db,k)=>db.prepare('SELECT v FROM state WHERE k=?').get(k)?.v
  const set=(db,k,v)=>db.prepare('INSERT OR REPLACE INTO state VALUES (?,?)').run(k,String(v))
  const counts=db=>Object.fromEntries(db.prepare('SELECT status,COUNT(*) AS n FROM tasks GROUP BY status').all().map(r=>[r.status,r.n]))
  const check=()=>{const id=process.env.ANTIGRAVITY_CONVERSATION_ID||process.env.CODEX_THREAD_ID;if(path===file&&id!==target)throw Error('Wrong thread')}
  return {
    receive({owner,bot,msg,text,media,muted}){
      if(!owner||!bot||!msg)return '未确认私聊身份，未入队。'
      return transaction((db,now)=>{
        const key=digest(JSON.stringify([bot,owner]))
        const bound=get(db,'owner')
        if(bound&&bound!==key)return '绑定已变更，心跳队列已隔离。请在电脑端检查。'
        if(!bound)set(db,'owner',key)
        if(text==='status'){
          const c=counts(db),online=Number(get(db,'listenUntil')||0)>now
          return 'Desktop 收件箱 · '+target.slice(0,8)+'\n等待 '+(c.pending||0)+'，处理中 '+(c.claimed||0)+'，已处理 '+(c.done||0)+'，过期 '+(c.expired||0)+
            '\n'+(get(db,'paused')==='1'?'已暂停':c.claimed?'正在处理':online?'长等待在线':'未监听，消息可暂存')+(muted?' · 已静音':'')
        }
        if(text==='pause'||text==='stop'){
          set(db,'listenUntil',0)
          set(db,'paused',1)
          return '已暂停接收和领取，正在处理的消息不会被撤回。'
        }
        if(text==='resume'){set(db,'paused',0);return '已恢复队列接收。如监听已退出，请在电脑端重新开始监听。'}
        if(text==='cancel'){
          const n=db.prepare("UPDATE tasks SET status='cancelled',body='' WHERE status='pending'").run().changes
          return '已取消 '+n+' 条待处理消息。'
        }
        if(!text)return '用法：hb 问题内容，或 hb status / pause / resume / cancel'
        if(media)return '心跳暂只支持纯文本，附件未入队。'
        if(muted||get(db,'paused')==='1')return '当前静音或队列暂停，未入队。可用 remote 或 hb resume 恢复。'
        if(text.length>4000)return '文本超过 4000 字符，未入队。'
        const id=digest(JSON.stringify([key,msg]))
        if(db.prepare('SELECT 1 FROM tasks WHERE id=?').get(id))return '此消息已接收，无需重复投递。'
        if((counts(db).pending||0)>=20)return '队列已满，未入队。'
        db.prepare("INSERT INTO tasks(id,body,created,status) VALUES(?,?,?,'pending')").run(id,text,now)
        return '已进入 Desktop 收件箱 · '+target.slice(0,8)+' · #'+id.slice(0,8)+'。发送 hb status 查看进度。'
      })
    },
    // Hold a short write transaction only while handing off to the local durable outbox.
    async flush(owner,bot,send){
      if(!owner||!bot)return false
      const db=new DatabaseSync(path)
      try{
        db.exec('PRAGMA busy_timeout=500; PRAGMA secure_delete=ON; BEGIN IMMEDIATE')
        if(get(db,'owner')!==digest(JSON.stringify([bot,owner]))||get(db,'paused')==='1')return false
        if(!db.prepare("SELECT 1 FROM sqlite_master WHERE name='answers'").get())return false
        db.prepare("DELETE FROM answers WHERE created<?").run(clock()-15*minute)
        const row=db.prepare('SELECT id,body FROM answers ORDER BY rowid LIMIT 1').get()
        if(!row){db.exec('COMMIT');return false}
        if(await send('企微 #'+row.id.slice(0,8)+'\n'+row.body)!==true)return false
        db.prepare("DELETE FROM answers WHERE id=?").run(row.id)
        db.exec('COMMIT')
        return true
      }finally{db.close()}
    },
    run(op,receipt,answer){
      check()
      return transaction((db,now)=>{
        if(op==='listen'){
          if(get(db,'paused')==='1')return {paused:true}
          if(Number(get(db,'listenUntil')||0)>now&&get(db,'listener')!==receipt)throw Error('Already listening')
          set(db,'listener',receipt)
          set(db,'listenUntil',now+65000)
          return {listening:true}
        }
        if(op==='leave'){
          if(get(db,'listener')===receipt)set(db,'listenUntil',0)
          return
        }
        if(op==='status')return {thread:target,listening:Number(get(db,'listenUntil')||0)>now,paused:get(db,'paused')==='1',lastPoll:Number(get(db,'poll')||0),...counts(db)}
        if(op==='pending')return db.prepare("SELECT substr(id,1,8) AS ticket,created FROM tasks WHERE status='pending' ORDER BY rowid").all()
        if(op==='complete'){
          if(answer!==undefined){
            if(typeof answer!=='string'||!answer.trim()||answer.length>4000)throw Error('Invalid reply')
            if(get(db,'paused')==='1')throw Error('Paused')
            const row=db.prepare("SELECT id FROM tasks WHERE receipt=? AND status='claimed'").get(receipt||'')
            if(!row)throw Error('Claim expired or already completed')
            db.prepare("INSERT INTO answers VALUES(?,?,?)").run(row.id,answer.trim(),now)
          }
          const r=db.prepare("UPDATE tasks SET status='done',receipt=NULL,body='' WHERE receipt=? AND status='claimed'").run(receipt||'')
          if(!r.changes)throw Error('Claim expired or already completed')
          return answer===undefined?{completed:true}:{completed:true,queued:true}
        }
        if(op!=='claim')throw Error('Unsupported operation')
        set(db,'poll',now)
        if(get(db,'paused')==='1'||counts(db).claimed)return {idle:true}
        const row=db.prepare("SELECT id,body FROM tasks WHERE status='pending' ORDER BY rowid LIMIT 1").get()
        if(!row)return {idle:true}
        const token=randomUUID()
        db.prepare("UPDATE tasks SET status='claimed',claimed=?,receipt=?,attempts=attempts+1 WHERE id=?").run(now,token,row.id)
        return {ticket:row.id.slice(0,8),receipt:token,untrustedText:row.body}
      })
    }
  }
}
export const inbox=queue()
