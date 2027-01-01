import cfg from './config.js'
import {probe} from './probe.js'
const $=id=>document.getElementById(id),labels=['Previous','Rebuilt','Rollback']
const short=i=>cfg.ids[i].slice(0,7)
const cells=cfg.ids.map((id,i)=>{
 const row=$('matrix').insertRow()
 row.insertCell().textContent=short(i)
 return labels.map(()=>row.insertCell())
})
let pending
function inspect(i,j,r){
 $('details').textContent=short(i)+' / '+labels[j]+' · '+(r.step||'Frame')+'\n'+(r.error||r.receipt+' · '+r.tours+' tours · '+r.facts+' page facts')+'\n'+(r.explicit===undefined?'No network evidence':r.explicit?'Network lists website_get_tours_state explicitly.':'Previous network uses automatic registration.')
}
async function run(){
 $('go').disabled=true;$('details').textContent=''
 cells.flat().forEach(c=>c.textContent='—')
 const runs=[]
 try{
 for(let j=0;j<3;j++){
 $('status').textContent='Reading '+labels[j].toLowerCase()+' network…'
 const row=await Promise.all(cfg.ids.map((id,i)=>probe(i,j===1)))
 runs.push(row)
 row.forEach((r,i)=>{
 const btn=document.createElement('button')
 btn.textContent=r.verdict;btn.className=r.verdict
 btn.setAttribute('aria-label',short(i)+' '+labels[j]+' '+r.verdict)
 btn.onclick=()=>inspect(i,j,r);cells[i][j].replaceChildren(btn)
 })
 }
 const broken=runs[1].findIndex((r,i)=>r.verdict==='Breaks'&&runs[0][i].verdict==='Pass')
 $('status').textContent=broken<0?'Review the measured results below.':'Hold release · '+short(broken)+' regressed'
 $('note').textContent='Publisher rollback · '+runs[2].filter(r=>r.verdict==='Pass').length+' of 3 reads passed. Select a cell for evidence.'
 inspect(Math.max(0,broken),1,runs[1][Math.max(0,broken)])
 return {callers:cfg.ids,columns:labels,runs}
 }finally{$('go').disabled=false;$('go').textContent='Replay comparison →'}
}
export function compare(){return pending??=run().finally(()=>pending=null)}
$('go').onclick=compare
cells.flat().forEach(c=>c.textContent='—')
