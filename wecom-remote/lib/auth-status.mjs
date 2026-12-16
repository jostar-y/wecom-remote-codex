export function authStatus(error){
  const message=String(error?.message||'')
  const code=Number(error?.errcode)||Number(/\(code: (-?\d+)\)/.exec(message)?.[1])
  if(!code)return ''
  let detail=''
  if(/invalid bot[_ ]?id or secret/i.test(message))detail=' (invalid Bot ID or Secret)'
  else if(/signature is incorrect|invalid signature/i.test(message))detail=' (signature rejected)'
  else if(/bot .*disabled/i.test(message))detail=' (bot disabled)'
  else if(/bot .*not found/i.test(message))detail=' (bot not found)'
  return 'WeCom authentication rejected. Error '+code+detail
}
