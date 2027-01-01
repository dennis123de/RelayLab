import {chromium} from 'playwright-core'
import {spawn} from 'node:child_process'
import {writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const server=spawn(process.execPath,['serve.mjs'],{stdio:'inherit'})
let browser
try{
 browser=await chromium.launch({channel:'chrome',headless:true})
 const p=await browser.newPage({viewport:{width:1280,height:1060}})
 p.on('pageerror',e=>console.log('page error',e.message))
 p.on('requestfailed',r=>console.log('failed',r.url(),r.failure()))
 await p.goto('http://127.0.0.1:4400')
 await p.click("#go"); await p.waitForSelector("button.Breaks",{timeout:50000});await p.waitForSelector("#go:enabled");console.log(await p.locator("#note").innerText(),await p.locator("#assistant-status").innerText());await p.screenshot({path:"proof/matrix.png",clip:{x:0,y:0,width:1280,height:1060},captureBeyondViewport:true});const matrix=await p.evaluate(async()=>{
 const {compare}=await import("./app.js"),{default:cfg}=await import('./config.js')
 return {cfg,...await compare()}
 })
 console.log(JSON.stringify(matrix.runs))
 assert.deepEqual(matrix.runs.map(row=>row.map(x=>x.verdict)),[['Pass','Pass','Pass'],['Breaks','Pass','Pass'],['Pass','Pass','Pass']])
 for(const row of matrix.runs)for(const r of row)if(r.verdict==="Pass"){assert.equal(r.facts,10);assert.equal(r.tours,4)}
 writeFileSync('proof/frames.json',JSON.stringify({chrome:browser.version(),...matrix},null,2))
}finally{await browser?.close();server.kill()}
