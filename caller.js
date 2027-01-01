import cfg from './config.js'
import {ActionRegistry} from './runtime/actions.js'
import {registerRemoteActions} from './runtime/action-transport.js'
import {AgentNetwork} from './runtime/kernel.js'
import {buildToolTable,dispatchToolCall} from './runtime/runner.js'
const host=cfg.origins[0],base=cfg.origins[4],name='marrow_point_harbor_tours'
const get=async file=>{const res=await fetch(base+'/'+file,{credentials:'omit',cache:'no-store'});if(!res.ok)throw Error(file+' '+res.status);return res.json()}
addEventListener('message',async e=>{
 if(e.origin!==host||e.source!==parent||e.data?.type!=='probe')return
 let step='Network',result={type:'evidence',id:e.data.id}
 try{
 const manifest=await get('agent-manifest.json')
 const config=await get(e.data.rebuilt?name+'.network.json':'previous.json')
 const network=new AgentNetwork(config,name),actions=new ActionRegistry()
 const spec=network.getAgentSpec('harbor_tours_assistant')
 result.explicit=spec.tools.includes('website_get_tours_state')
 step='Bridge'
 await registerRemoteActions(actions,{base,network:name},manifest)
 const ctx={manifest,network,actions,isTop:false,baseOrigin:base,displayOrigin:new URL(base).host,slyData:{},trace:{note(){}}}
 step='Tool registration'
 const {toolByName}=await buildToolTable(ctx,spec,[],null)
 const entry=toolByName.get('website_get_tours_state')
 if(entry?.kind!=='website')throw Error('Read tool unavailable')
 step='Read tours'
 const receipt=await dispatchToolCall(ctx,entry,{},null,[])
 result.receipt=receipt.status
 result.facts=Object.keys(receipt.result?.pageFacts||{}).length
 result.tours=Object.keys(receipt.result?.tours||{}).length
 result.verdict=receipt.status==='succeeded'&&result.facts>0&&result.tours>0?'Pass':'Incomplete'
 }catch(err){result.error=err.message;result.verdict=step==='Tool registration'&&err.message==='Duplicate website tool: website_get_tours_state'?'Breaks':'Inconclusive'}
 parent.postMessage({...result,step},host)
})
parent.postMessage({type:'ready'},host)
