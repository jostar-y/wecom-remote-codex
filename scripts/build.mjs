import fs from 'node:fs'
import {buildSync} from 'esbuild-wasm'

const root='wecom-remote'
const names=new Set()
for(const [output,entry] of Object.entries({sdk:'@wecom/aibot-node-sdk/dist/index.cjs.js',qr:'qrcode/lib/server.js'})){
  const {metafile}=buildSync({
    entryPoints:['./node_modules/'+entry],outfile:root+'/lib/'+output+'.cjs',
    platform:'node',format:'cjs',bundle:true,metafile:true,
    external:['bufferutil','utf-8-validate']
  })
  for(const file of Object.keys(metafile.inputs)){
    const name=file.match(/^node_modules\/((?:@[^/]+\/)?[^/]+)/)?.[1]
    if(name)names.add(name)
  }
}
fs.cpSync('node_modules/ws',root+'/vendor/ws',{recursive:true})
const notices=[]
for(const name of [...names].sort()){
  const dir='node_modules/'+name+'/'
  const pkg=JSON.parse(fs.readFileSync(dir+'package.json','utf8'))
  const file=fs.readdirSync(dir).find(f=>/^license(\..*)?$/i.test(f))
  let text
  if(file)text=fs.readFileSync(dir+file,'utf8')
  else if(['agent-base','https-proxy-agent'].includes(name)){
    const doc=fs.readFileSync(dir+'README.md','utf8')
    text=doc.slice(doc.indexOf('(The MIT License)')).split(/\n\[/)[0].replaceAll('&lt;','<').replaceAll('&gt;','>')
  }else if(name==='@wecom/aibot-node-sdk'&&pkg.license==='MIT'){
    text='WecomTeam, https://github.com/WecomTeam/aibot-node-sdk\n\n'+fs.readFileSync('LICENSE','utf8').split('Permission is hereby granted')[1].replace(/^/,'Permission is hereby granted')
  }else throw Error('Missing license for '+name)
  notices.push(name+' '+pkg.version+' ('+pkg.license+')\n'+text.trim().replaceAll('\r\n','\n'))
}
fs.writeFileSync(root+'/lib/THIRD-PARTY.txt',notices.join('\n\n')+'\n')
console.log('Built SDK and QR bundles with '+names.size+' dependency notices.')
