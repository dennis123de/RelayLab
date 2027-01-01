import http from 'node:http'
import {readFile} from 'node:fs/promises'
import {resolve,sep,extname} from 'node:path'
for(const [i,d] of ['site','caller0','caller1','caller2','publisher'].entries()){
 const root=resolve('dist',d)
 http.createServer(async(req,res)=>{
 try{
 const path=resolve(root,'.'+decodeURIComponent(new URL(req.url,'http://localhost').pathname))
 if(!path.startsWith(root+sep)&&path!==root)throw Error()
 const f=path===root?resolve(root,'index.html'):path
 const body=await readFile(f)
 res.writeHead(200,{'Access-Control-Allow-Origin':'*','Cache-Control':'no-store','Content-Type':({'.html':'text/html; charset=utf-8','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml'})[extname(f)]||'application/octet-stream'})
 res.end(body)
 }catch{res.writeHead(404);res.end()}
 }).listen(4400+i,'127.0.0.1')
}
