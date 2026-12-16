import WebSocket from './vendor/ws/wrapper.mjs'

const endpoint='wss://openws.work.weixin.qq.com'
const options={handshakeTimeout:12000,perMessageDeflate:false,maxPayload:8*1024*1024}
export function diagnostic(error){
  const status=/Unexpected server response: (\d{3})/.exec(error?.message||'')
  if(status)return 'HTTP '+status[1]+' during WebSocket upgrade'
  if(error?.message?.includes('timed out'))return 'Handshake timed out'
  return /^[A-Z0-9_]+$/.test(error?.code||'')?error.code:'Connection interrupted'
}

export function check(){
  const ws=new WebSocket(endpoint,options)
  ws.once('open',()=>{
    console.log('WeCom WebSocket handshake passed (HTTP 101). No credentials sent.')
    ws.terminate()
  })
  ws.once('error',error=>{
    console.error('WeCom handshake failed.',diagnostic(error))
    process.exitCode=1
  })
}

check()
