import {spawn} from 'node:child_process';
import {resolve} from 'node:path';
import {writeFileSync} from 'node:fs';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
process.chdir(fileURLToPath(new URL('.',import.meta.url)));
const root=resolve(process.argv[2]);
process.chdir('lab');
delete process.env.CONFORMANCE_OTARI_API_KEY;
for(const [id,site,port] of [['old','old/examples/guesthouse_agentified',8080],['new','lab/examples/harbor_tours_agentified',8081]]){
 const server=spawn(process.execPath,['skills/agentify-website/scripts/serve_site.mjs',resolve(root,site),'--port',String(port)],{windowsHide:true});
 try {
 await once(server.stdout,'data');
 const check=spawn(process.execPath,['conformance/check_site.mjs','http://'+(port===8080?'127.0.0.1':'localhost')+':'+port+'/','--local-site','--chrome','C:/Program Files/Google/Chrome/Application/chrome.exe'],{windowsHide:true});
 let s='';for(const stream of [check.stdout,check.stderr])stream.on('data',x=>s+=x);
 const [status]=await once(check,'close');writeFileSync(resolve(root,id+'-check.txt'),s); console.log(id,status,s.slice(-550));
 }finally{server.kill()}
}
