import {readTranscript,transcriptStat,extractTurns} from './antigravity-transcript.mjs'

const nowMs=()=>Date.now()

/**
 * Monitor Antigravity conversations across active and archived lists,
 * forwarding newly completed final assistant replies to WeCom.
 */
export function antigravityNotifications(client,appDataDir,deliver,{toInfo}={}){
  let startMs=null,watermarkMs=0,polling=false,generation=0
  let sizes=new Map()
  const seen=new Map(),retry=new Map()
  const key=(id,turnId)=>`${id}/${turnId}`

  function follow(on){
    if(on===(startMs!==null))return
    generation++
    startMs=on?nowMs():null
    watermarkMs=startMs||0
    retry.clear()
    sizes.clear()
  }

  function handled(id,turnId){
    seen.set(key(id,turnId),nowMs())
  }

  async function poll(){
    if(startMs===null||polling)return
    polling=true
    const epoch=generation,now=nowMs(),fromMs=Math.max(startMs,watermarkMs-20000)
    const candidates=new Map(retry),nextSizes=new Map()
    try{
      const rows=await client.listAllConversations({includeArchived:true,limit:500})
      if(epoch!==generation)return

      const stats=await Promise.all(rows.map(async c=>{
        const st=await transcriptStat(appDataDir,c.id)
        return [c,st?st.size:null]
      }))
      if(epoch!==generation)return

      for(const [c,size] of stats){
        if(size!==null)nextSizes.set(c.id,size)
        const updatedAt=Date.parse(c.state?.updateTime||'')||0
        const prevSize=sizes.get(c.id)
        const changed=size!==null&&prevSize!==undefined&&size!==prevSize
        const active=c.state?.runState==='RUN_STATE_RUNNING'||c.state?.runState==='RUN_STATE_CANCELLING'
        if(updatedAt>=fromMs||active||changed||retry.has(c.id)){
          candidates.set(c.id,{conv:c,fromMs:retry.get(c.id)?.fromMs??fromMs})
        }
      }

      let failures=0
      for(const [id,entry] of candidates){
        if(epoch!==generation)return
        try{
          const conv=entry.conv
          const runState=conv.state?.runState||'RUN_STATE_IDLE'
          if(runState==='RUN_STATE_RUNNING'||runState==='RUN_STATE_CANCELLING'){
            retry.set(id,{conv,fromMs:entry.fromMs})
            continue
          }
          const steps=await readTranscript(appDataDir,id)
          if(epoch!==generation)return
          const turns=extractTurns(steps)
          const completed=turns.filter(t=>t.finalText&&t.endedAt>=entry.fromMs)
          for(const turn of completed){
            if(epoch!==generation)return
            if(seen.has(key(id,turn.id)))continue
            const info=toInfo?toInfo(conv):conv
            if(await deliver(info,turn.finalText)===false)throw Error('Outbox unavailable')
            handled(id,turn.id)
          }
          retry.delete(id)
        }catch{
          if(epoch!==generation)return
          retry.set(id,entry)
          failures++
        }
      }

      if(epoch!==generation)return
      sizes=nextSizes
      watermarkMs=now
      const oldest=Math.min(now-120000,...Array.from(retry.values(),x=>x.fromMs-1000))
      for(const [k,at] of seen)if(at<oldest)seen.delete(k)
      return {failures}
    }finally{
      polling=false
    }
  }

  return {follow,poll,handled,get enabled(){return startMs!==null}}
}
