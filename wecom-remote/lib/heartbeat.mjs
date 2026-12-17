import {inbox} from './inbox.mjs'
try{
  console.log(JSON.stringify(inbox.run(process.argv[2],process.argv[3])))
}catch(error){
  console.error('Heartbeat inbox: '+error.message)
  process.exitCode=1
}
