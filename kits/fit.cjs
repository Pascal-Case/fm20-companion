'use strict'
// The manual generator passes a neutral photo through stdin. This process never
// writes graphics or receives the player's name, the save file or API credentials.
const fs=require('node:fs')
const path=require('node:path')
const {sha,check,png,json}=require('./storage.cjs')
const {seasonOf,sponsorOf}=require('./season.js')
const {render}=require('./render.cjs')

async function fit(dir,day,role,photo){
 const reg=json(path.join(dir,'registration.json'))
 const art=fs.readFileSync(path.join(dir,'art.json'))
 check(sha(art)===reg.art,'로고 또는 마스크 변경 확인 필요')
 const {assets}=JSON.parse(art)
 const year=seasonOf(day)
 sponsorOf(year)
 check(role==='keeper'||role==='field','포지션 오류')
 const {faces}=await render(year,assets,[{
  id:'new',original:png(photo,621),keeper:role==='keeper',clean:true
 }],false,reg.browser)
 return png(faces.new,621)
}
if(require.main===module){
 const [dir,day,role]=process.argv.slice(2)
 fit(dir,day,role,fs.readFileSync(0)).then(data=>process.stdout.write(data)).catch(e=>{
  console.error(e.message)
  process.exitCode=1
 })
}
