import {createBindCode,readUserConfig} from './lib/core/config.mjs'
const dir=process.argv[2]
if(!readUserConfig(dir).ownerUserId)createBindCode(dir)
