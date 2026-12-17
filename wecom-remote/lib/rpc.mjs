import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'

export async function server(exe, cwd, onExit=()=>{}) {
  const child=spawn(exe,['app-server','--listen','stdio://'],{cwd,windowsHide:true,stdio:['pipe','pipe','ignore']})
  const workers=new Set()
  const exited=new Promise(resolve=>child.once('exit',resolve))
  const waiting=new Map()
  let n=0, closed=false
  function finish(){
    if(closed)return
    closed=true
    for(const {reject} of waiting.values())reject(Error('Codex disconnected'))
    waiting.clear()
    onExit()
  }
  function write(obj){if(!closed)child.stdin.write(JSON.stringify(obj)+'\n')}
  const api={
    event(){},
    request:async()=>{throw Error('unsupported')},
    async spawnWorker(onExit){
      let worker
      worker=await server(exe,cwd,()=>{workers.delete(worker);onExit()})
      workers.add(worker)
      return worker
    },
    async end(){
      if(closed)return
      const timer=setTimeout(()=>child.kill(),3000)
      try{child.stdin.end();await exited}finally{clearTimeout(timer)}
    },
    close(){
      for(const worker of workers)worker.close()
      if(!closed){child.stdin.end();child.kill()}
    },
    call(method,params={}){
      return new Promise((resolve,reject)=>{
        if(closed)return reject(Error('Codex unavailable'))
        const id=++n
        const timer=setTimeout(()=>{waiting.delete(id);reject(Error(method+' timed out'))},45000)
        waiting.set(id,{resolve:v=>{clearTimeout(timer);resolve(v)},reject:e=>{clearTimeout(timer);reject(e)}})
        write({id,method,params})
      })
    }
  }
  child.once('error',finish)
  child.once('exit',finish)
  child.stdin.on('error',finish)
  createInterface({input:child.stdout}).on('line',line=>{
    let msg
    try{msg=JSON.parse(line)}catch{return}
    const {method,id,params}=msg
    if(method && id!=null){
      Promise.resolve().then(()=>api.request(method,params)).then(result=>write({id,result}),
        ()=>write({id,error:{code:-32601,message:'Unavailable in WeCom'}}))
    }else if(method){api.event(method,params||{})}
    else{
      const p=waiting.get(id);waiting.delete(id)
      if(msg.error)p?.reject(Error('Codex '+methodName(msg.error)))
      else p?.resolve(msg.result)
    }
  })
  function methodName(e){return 'RPC '+Number(e.code)+' '+String(e.message||'').split('\n')[0].slice(0,100)}
  try{
    await api.call('initialize',{clientInfo:{name:'wecom_remote',title:'WeCom Remote',version:'0.2.7'},capabilities:{experimentalApi:true}})
    write({method:'initialized'})
    return api
  }catch(e){api.close();throw e}
}
