import {spawn} from 'node:child_process'
import {once} from 'node:events'
const s=spawn(process.execPath,['serve.mjs'],{stdio:'inherit'})
try{
 await new Promise(r=>setTimeout(r,700))
 const c=spawn(process.execPath,['proof/lab/conformance/check_site.mjs','http://127.0.0.1:4400/','--local-site','--chrome',process.env.CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe'],{stdio:'inherit'})
 process.exitCode=(await once(c,'close'))[0]
}finally{s.kill()}
