import {execFileSync as run} from 'node:child_process';
import {writeFileSync, mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {fileURLToPath} from 'node:url';
process.chdir(fileURLToPath(new URL('.',import.meta.url)));
const git=(...args)=>run('git',['-C','upstream',...args],{encoding:'utf8',maxBuffer:8e6}).trim();
const dir=mkdtempSync(join(tmpdir(),'relay245-'));
const name='marrow_point_harbor_tours', tool='website_get_tour_state',baseOrigin='https://partner.example';
const rows=[];
for(const rev of ['2e60b89','892bcb8^','7c2644a','7d00d2b']){
 const sha=git('rev-parse',rev), prefix='skills/agentify-website/runtime';
 const archive=join(dir,sha+'.tar');
 git('archive','-o',archive,'--prefix='+sha+'/',sha,prefix);
 run('tar',['-xf',archive,'-C',dir]);
 const load=f=>import(pathToFileURL(join(dir,sha,prefix,f+'.js')));
 const {AgentNetwork}=await load('kernel'),{buildToolTable}=await load('runner');
 for(const partner of ['892bcb8^','892bcb8','7d00d2b']){
 const file=f=>JSON.parse(git('show',partner+':tests/linking/fixtures/partner_site/'+f));
 const manifest=file('agent-manifest.json'),config=file(name+'.network.json');
 const network=new AgentNetwork(config,name);
 const action={name:'get_tour_state',availability:'bridge',effect:'read',description:'Read tours',inputSchema:{type:'object',properties:{}},ref:{base:baseOrigin,network:name,name:'get_tour_state'}};
 const ctx={manifest,network,baseOrigin,isTop:false,actions:{catalog:()=>[action]}};
 let result;
 try{
 const {toolByName,toolSchemas}=await buildToolTable(ctx,network.getAgentSpec('harbor_tours_assistant'),[],null);
 result=toolByName.get(tool)?.kind==='website'&&toolSchemas.filter(t=>t.function.name===tool).length===1?'PASS':'WRONG TABLE '+JSON.stringify([...toolByName.keys()]);
 }catch(e){result=e.message}
 const expected=['2e60b89','892bcb8^'].includes(rev)&&partner!=='892bcb8^'?'Duplicate website tool: '+tool:'PASS';
 console.log(rev,partner,result);
 rows.push({caller:sha,partner:git('rev-parse',partner),result,expected});
 if(result!==expected)process.exitCode=1;
 }
}
writeFileSync('results.json',JSON.stringify(rows,null,2)+'\n');
