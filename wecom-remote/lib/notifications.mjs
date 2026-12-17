import {stat} from 'node:fs/promises'
import {target as heartbeatTarget,idle} from './inbox.mjs'
// The app server serving the phone does not receive events from the Desktop
// process. Read completed turns from the signed-in account's saved threads.
const sources=['cli','vscode','appServer','exec','unknown']
const second=()=>Math.floor(Date.now()/1000)

export function notifications(call,deliver){
  let start=null, watermark=0, polling=false, generation=0
  let sizes=new Map()
  const seen=new Map(), retry=new Map()
  const key=(thread,turn)=>thread+'/'+turn
  function follow(on){
    if(on===(start!==null))return
    generation++
    start=on?second():null
    watermark=start||0
    retry.clear()
    sizes.clear()
  }
  function handled(id,turn){seen.set(key(id,turn),second())}
  async function poll(){
    if(start===null||polling)return
    polling=true
    const epoch=generation, now=second(), from=Math.max(start,watermark-20)
    const candidates=new Map(retry), nextSizes=new Map()
    try{
      for(const archived of [false,true]){
        let cursor
        do{
          const page=await call('thread/list',{currentAccountOnly:true,sourceKinds:sources,
            limit:100,sortKey:'updated_at',sortDirection:'desc',archived,cursor})
          if(epoch!==generation)return
          // On Windows an open Desktop rollout may grow without changing updatedAt.
          // Stat only paths returned for this account; never read the rollout contents.
          const rows=await Promise.all(page.data.map(async t=>{
            if(archived||!t.path)return [t,null]
            try{return [t,(await stat(t.path)).size]}catch{return [t,null]}
          }))
          if(epoch!==generation)return
          for(const [t,size] of rows){
            if(size!==null)nextSizes.set(t.id,size)
            const changed=size!==null&&size!==sizes.get(t.id)
            if(t.updatedAt>=from||t.status?.type==='active'||changed||retry.has(t.id)){
              candidates.set(t.id,{t,from:retry.get(t.id)?.from??from,
                probe:changed&&!sizes.has(t.id)&&t.updatedAt<from&&!retry.has(t.id)})
            }
          }
          // Older pages can contain a live Desktop session with a stale timestamp.
          cursor=(!archived||page.data.at(-1)?.updatedAt>=from)?page.nextCursor:null
        }while(cursor)
      }
      let failures=0
      for(const [id,entry] of candidates){
        if(epoch!==generation)return
        try{
          // First observation: check completion metadata before requesting any text.
          if(entry.probe){
            const head=await call('thread/turns/list',{threadId:id,limit:2,itemsView:'notLoaded',sortDirection:'desc'})
            if(epoch!==generation)return
            if(!head.data.some(t=>t.completedAt>=entry.from||t.status==='inProgress'||
                (t.completedAt==null&&t.startedAt>=entry.from))){
              retry.delete(id)
              continue
            }
          }
          const batch=[]
          let cursor,active=false
          do{
            const page=await call('thread/turns/list',{threadId:id,limit:10,itemsView:'full',sortDirection:'desc',cursor})
            if(epoch!==generation)return
            let older=false
            for(const turn of page.data){
              // Another app server may show a live turn as interrupted with
              // no completion timestamp. Do not forward partial commentary.
              if(turn.status==='inProgress'||turn.completedAt==null){
                if(!cursor&&turn===page.data[0])active=true
                continue
              }
              if(turn.completedAt<entry.from){older=true;continue}
              batch.push(turn)
            }
            cursor=older?null:page.nextCursor
          }while(cursor)
          for(const turn of batch.reverse()){
            if(epoch!==generation)return
            if(seen.has(key(id,turn.id)))continue
            const messages=turn.items.filter(i=>i.type==='agentMessage'&&i.phase!=='commentary'&&i.text?.trim())
            const answer=messages.findLast(i=>i.phase==='final_answer')||messages.at(-1)
            if(!answer)continue
            if(id===heartbeatTarget&&answer.text.trim()===idle){handled(id,turn.id);continue}
            if(await deliver(entry.t,answer.text)===false)throw Error('Outbox unavailable')
            handled(id,turn.id)
          }
          if(active)retry.set(id,{t:entry.t,from:Math.max(start,now-20)})
          else retry.delete(id)
        }catch{
          if(epoch!==generation)return
          retry.set(id,entry)
          failures++
        }
      }
      if(epoch!==generation)return
      sizes=nextSizes
      watermark=now
      const oldest=Math.min(now-120,...Array.from(retry.values(),x=>x.from-1))
      for(const [k,at] of seen)if(at<oldest)seen.delete(k)
      return {failures}
    }finally{polling=false}
  }
  return {follow,poll,handled,get enabled(){return start!==null}}
}
