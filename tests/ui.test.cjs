'use strict'

// Run separately from the dependency-free analysis tests. No game files needed.
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {readFileSync}=require('node:fs')
const {join}=require('node:path')
const {chromium}=require('playwright')
const blue='rgb(119, 185, 255)',red='rgb(255, 148, 136)'
const read=name=>readFileSync(join(__dirname,'..','web',name),'utf8')
const page=read('index.html').replace('/*STYLE*/',read('style.css'))
  .replace('/*STADIUM*/',readFileSync(join(__dirname,'..','web','stadium.jpg')).toString('base64'))
  .replace('/*ANALYSIS*/',read('analysis.js')).replace('/*FONTS*/',read('fonts.js')).replace('/*REPLAY*/',read('replay.js'))
  .replace('/*MATCHDAY_STYLE*/',read('matchday.css')).replace('/*MATCHDAY*/',read('matchday.js'))
  .replace('/*REMATCH_STYLE*/',read('rematch.css')).replace('/*REMATCH*/',read('rematch.js'))
  .replace('/*YOUTH*/',read('youth.js'))
  .replace('/*SEASON*/',read('season.js')).replace('/*SEASON_VIEW*/',read('season-view.js'))
  .replace('/*SEASON_STYLE*/',read('season.css'))
  .replace('/*RECORDS*/',read('records.js')).replace('/*RECORDS_VIEW*/',read('records-view.js'))
  .replace('/*RECORDS_STYLE*/',read('records.css'))
  .replace('/*TRAINING_STYLE*/',read('training.css')).replace('/*TRAINING*/',read('training.js'))
  .replace('/*SOCIAL_STYLE*/',read('social.css')+'\n'+read('community.css')).replace('/*SOCIAL*/',read('social-settings.js')+'\n'+read('community.js')+'\n'+read('social.js'))
  .replace('/*WORLD_TRAINING*/',read('world-training.js'))
  .replace('/*WORLD_DRILLS*/',read('world-drills.js'))
  .replace('/*WORLD_BRIDGE*/',read('world-bridge.js'))
  .replace('/*WORLD_STYLE*/',read('world.css')).replace('/*WORLD_SCENE*/',read('world-scene.js')).replace('/*WORLD*/',read('world.js'))
  .replace('/*APP*/',read('app.js'))
  .replaceAll('/*VERSION*/','0.0.0-test')

test('The crest, navigation and connection fit the dashboard in both densities',async t=>{
 const browser=await chromium.launch({executablePath:process.env.QA_BROWSER||undefined})
 t.after(()=>browser.close())
 const p=await browser.newPage({offline:true,reducedMotion:'reduce'})
 await p.setContent(page)
 await p.evaluate(v=>{receive(v);receive({state:'snapshot'})},snapshot(2))
 assert.equal(await p.title(),'FM20 Companion · 2경기 · 3명')
 assert.ok(await p.getByRole('img',{name:'FM20 Companion'}).isVisible())
 await p.click('#mainnav [data-page=season]')
 assert.equal(await p.locator('#mainnav [aria-current=page]').innerText(),'시즌 결산')
 for(const width of [320,681,760,941,1211,1366,1915]){
  await p.setViewportSize({width,height:860})
  for(let i=0;i<2;i++){
   const fits=await p.evaluate(()=>{
    const bounds=s=>document.querySelector(s).getBoundingClientRect()
    const brand=bounds('.brand'),nav=bounds('#mainnav'),actions=bounds('.actions')
    return brand.left>=0 && brand.right<=actions.left && actions.right<=innerWidth &&
     (innerWidth<=680 ? nav.top>=brand.bottom : brand.right<=nav.left && nav.right<=actions.left) &&
     [...document.querySelectorAll('header button')].every(b=>b.clientWidth>=b.scrollWidth)
   })
   assert.ok(fits,`header overflow at ${width}px`)
   await p.getByRole('button',{name:'컴팩트',exact:true}).click()
  }
 }
 await p.click('#connection')
 assert.match(await p.innerText('.source h1'),/FM20 Companion 0\.0\.0-test/)
})

test('First connection, fixture lookup and roster inspection stay usable without a native bridge',async t=>{
 const browser=await chromium.launch({executablePath:process.env.QA_BROWSER||undefined})
 t.after(()=>browser.close())
 const p=await browser.newPage({viewport:{width:760,height:540},offline:true,reducedMotion:'reduce'})
 const errors=[]
 p.on('pageerror',e=>errors.push(e.message))
 p.setDefaultTimeout(4000)
 await p.setContent(page)
 const load=data=>p.evaluate(x=>receive(x),data)
 const active=selector=>p.evaluate(sel=>document.activeElement.matches(sel),selector)
 await load({state:'waiting'})
 assert.match(await p.innerText('.setup'),/선수단 HTML/)
 assert.equal(await p.locator('.setup [data-ready=false]').count(),2)
 await p.click('#checkSource')
 assert.ok(await active('#returnSource'))
 await p.keyboard.press('Escape')
 assert.ok(await active('#checkSource'))
 const v=snapshot(12),games=v.save.history.matches
 games[1].sides[0].name='파리 생제르맹'
 games[5].sides[0].name='파리 FC'
 await load(v)
 const stats=await p.innerText('#sheet')
 await p.fill('#matchQuery','파 리')
 assert.equal(await p.locator('.game:visible').count(),2)
 assert.equal(await p.innerText('#sheet'),stats)
 await p.evaluate(()=>document.getElementById('matchQuery').setSelectionRange(1,2,'backward'))
 await load(v)
 assert.deepEqual(await p.locator('#matchQuery').evaluate(q=>[q===document.activeElement,q.selectionStart,q.selectionEnd,q.selectionDirection]),[true,1,2,'backward'])
 await p.keyboard.press('Enter')
 assert.match(await p.innerText('.scores'),/파리 생제르맹/)
 assert.ok(await active('.game[aria-pressed=true]'))
 await p.keyboard.press('ArrowDown')
 assert.match(await p.innerText('.scores'),/파리 FC/)
 await p.fill('#matchQuery','2024-11-01')
 assert.equal(await p.locator('.game:visible').count(),1)
 await p.fill('#matchQuery','없는 구단')
 await p.click('#clearMatch')
 assert.ok(await active('#matchQuery'))
 assert.equal(await p.locator('.game:visible').count(),12)
 const board=await p.locator('.board').elementHandle()
 await p.locator('#detail').evaluate(panel=>panel.scrollTop=panel.scrollHeight)
 await p.press('[data-detail=numbers]','ArrowRight')
 assert.ok(await active('[data-detail=duel]'))
 await p.keyboard.press('Enter')
 assert.ok(await board.evaluate(e=>e.isConnected))
 assert.ok(await p.evaluate(()=>$('sheet').getBoundingClientRect().top>=document.querySelector('#detail .tabs').getBoundingClientRect().bottom-1))
 assert.ok(await p.locator('.meter strong').evaluateAll(els=>els.every(el=>el.clientHeight<30)))
 await p.press('[data-page=match]','ArrowRight')
 await p.keyboard.press('Enter')
 assert.ok(await p.isHidden('#sn-venue'))
 await p.click('#sn-filters')
 await p.selectOption('#sn-venue','0')
 assert.equal(await p.getAttribute('#sn-filters','aria-expanded'),'true')
 assert.match(await p.innerText('#sn-filters'),/1/)
 for(const width of [320,390,760,940,941,1280]){
  await p.setViewportSize({width,height:740})
  assert.ok(await p.locator('.sn-compare [data-mode]').evaluateAll(bs=>bs.length>=7&&bs.every(b=>b.clientWidth>=b.scrollWidth)),`season comparison labels at ${width}`)
  assert.ok(await p.evaluate(()=>$('page').scrollWidth<=$('page').clientWidth),`season layout at ${width}`)
 }
 await p.setViewportSize({width:390,height:800})
 await p.click('[data-page=players]')
 await p.fill('#query','Player')
 await p.keyboard.press('ArrowDown')
 await p.keyboard.press('End')
 assert.ok(await active('[data-profile="uid-2"]'))
 await p.keyboard.press('Enter')
 assert.ok(await active('#profileName'))
 assert.match(await p.innerText('#profileName'),/Player B/)
 assert.ok(await p.isHidden('#matchday'))
 await p.click('#backList')
 assert.ok(await active('[data-profile="uid-2"]'))
 await p.click('#moreColumns')
 assert.ok(await p.locator('tr[aria-selected=true] td:first-child').evaluate(td=>td.getBoundingClientRect().left>=0&&td.closest('#table').scrollLeft>0))
 await p.click('button[data-select=uid-2]')
 assert.ok(await p.isVisible('#matchday'))
 await p.keyboard.press('ArrowLeft')
 assert.ok(await active('[data-edition=paper]'))
 await p.keyboard.press('Escape')
 await p.fill('#query','xx-no-result')
 await p.click('#resetPlayers')
 assert.ok(await active('#query'))
 assert.equal(await p.innerText('#count'),'3')
 await p.click('[data-page=live]')
 assert.ok(await p.isVisible('#liveWaiting'))
 await load({state:'waiting',observed:{home:'Home',away:'Away',score:[0,0]}})
 assert.ok(await p.isHidden('#liveWaiting'))
 assert.ok(await p.isVisible('#noChanges'))
 await load({...v,static:true})
 assert.equal(await p.locator('#mainnav button:visible').count(),4)
 assert.ok(await p.isHidden('[data-page=world]'))
 assert.deepEqual(errors,[])
})

test('Ghost replay, verified duos and striker profiles share only the selected snapshot',async t=>{
 const browser=await chromium.launch({executablePath:process.env.QA_BROWSER||undefined})
 t.after(()=>browser.close())
 const p=await browser.newPage({viewport:{width:1152,height:805},offline:true,reducedMotion:'reduce'})
 const errors=[]
 p.on('pageerror',e=>errors.push(e.message))
 p.setDefaultTimeout(7500)
 await p.setContent(page)
 const v=snapshot(2),{traits}=require('../web/records.js')
 v.save.management={as_of:'2024-11-01'}
 for(const [i,a] of v.save.players.entries()){
  a.identity={relation:'first_team'}
  a.birth_year=i===0?1996:2006
  a.birth_day=150
  a.profile={positions:{ST:20},attributes:Object.fromEntries(traits.map(([k],j)=>[k,10+(i===2?1-j%2:j%2)]))}
 }
 for(const [i,f] of v.save.history.matches.entries()){
  f.us=0;f.id=i+1;f.date=i?'2023-11-01':'2024-11-01'
  f.competition='English Premier League';f.competition_uid=11
  f.sides=[{id:1,name:'Our team',score:i?0:2,shots:8},{id:2,name:'Visitors',score:0,shots:3}]
  f.goals=i?[]:[10,20].map(minute=>({side:0,minute,kind:0,scorer:'Player C',scorer_uid:3,path:{assist_uid:1}}))
  if(!i){f.lineup[0].assists=2;f.lineup[2].goals=2}
 }
 await p.evaluate(x=>receive(x),v)
 await p.click('#rc-ghost')
 assert.equal(await p.textContent('.rc-lane strong'),'2–0')
 await p.click('.rc-toggle')
 assert.equal(await p.textContent('.rc-lane strong'),'0–0')
 await p.click('.rc-toggle')
 assert.equal(await p.textContent('.rc-lane strong'),'1–0')
 await p.evaluate(x=>receive(x),snapshot(1))
 assert.equal(await p.textContent('.rc-lane strong'),'1–0')
 await p.keyboard.press('Escape')
 await p.waitForSelector('.rc-dialog',{state:'detached'})
 assert.equal(await p.locator('#rc-ghost').count(),0)
 await p.evaluate(x=>receive(x),v)
 await p.click('[data-page="season"]')
 assert.match(await p.textContent('.rc-season'),/승점 \+2/)
 assert.equal(await p.locator('[data-wire]').count(),1)
 await p.click('#rc-pair-0')
 assert.equal(await p.textContent('.rc-board strong'),'1–0')
 await p.click('.rc-toggle')
 assert.equal(await p.textContent('.rc-board strong'),'2–0')
 await p.click('.rc-close')
 await p.selectOption('#sn-venue','1')
 assert.equal(await p.locator('.rc-duos').count(),0)
 await p.click('[data-page="players"]')
 await p.click('#rc-styles')
 assert.equal(await p.locator('.rc-attr').count(),14)
 await p.keyboard.press('Escape')
 await p.evaluate(x=>receive({...x,static:true}),v)
 assert.equal(await p.isVisible('#rc-styles'),false)
 await p.click('[data-page="season"]')
 assert.equal(await p.locator('.rc-duos').count(),0)
 assert.deepEqual(errors,[])
})

test('Cobham keeps the planted foot fixed, exchanges positions and completes two minutes of passes',()=>{
 const {travel,create}=require('../web/world-training.js')
 let last
 for(let i=1;i<240;i++){
  const p=travel([932,517],[661,669],i/240,true,70)
  const side=p.feet.findIndex(f=>f.down)
  const f=p.feet[side],x=p.x+p.face*f.x*p.h/60,y=p.y+f.y*p.h/60
  if(last?.side===side)assert.ok(Math.hypot(x-last.x,y-last.y)<1e-6)
  last={x,y,side}
 }
 const sample=create({count:8,seed:235,keeper:true})
 const owners=[],seen=new Set()
 let prev
 const wings=new Set()
 for(let tick=0;tick<3600;tick++){
  const frame=sample(tick/30)
  const {owner,players,ball}=frame
  if(owner!=null&&owners.at(-1)!==owner)owners.push(owner)
  if(Math.abs(players[1].y-players[2].y)>100)wings.add(Math.sign(players[1].y-players[2].y))
  assert.ok(players.filter(p=>p.mode==='kick').length<=1)
  if(prev){
   assert.ok(Math.hypot(...ball.map((v,i)=>v-prev.ball[i]))<24)
   for(const [i,p] of players.entries()){
    assert.ok(Math.hypot(p.x-prev.players[i].x,p.y-prev.players[i].y)<9)
   }
  }
  prev=frame
 }
 assert.equal(wings.size,2)
 assert.equal(new Set(owners).size,8)
 for(let k=0;k<=owners.length-13;k++){
  const key=owners.slice(k,k+13).join(',')
  assert.ok(!seen.has(key),key)
  seen.add(key)
 }
 assert.deepEqual(sample(1.5),create({count:8,seed:235,keeper:true})(1.5))
})

test('Cobham corner kick reaches the keeper, knocks over one cone and resumes after the coach clears',()=>{
 const {create,sole}=require('../web/world-training.js')
 const sample=create({count:8,seed:1,corner:true,keeper:true})
 assert.equal(sample(1.5).players[0].mode,'signal')
 assert.deepEqual(sample(3).ball,sole(sample(3).players[0]))
 assert.equal(sample(4.62).owner,'keeper')
 assert.equal(sample(12.5).anecdote,false)
 assert.equal(sample(13).anecdote,true)
 assert.equal(sample(13).prop.tilt,1)
 assert.equal(sample(17).prop.tilt,1)
 assert.equal(sample(18).coach.bend,1)
 assert.equal(sample(19).prop.tilt,0)
 assert.equal(sample(24).owner,null)
 assert.equal(sample(24.5).owner,1)
 let prev
 for(let tick=0;tick<3600;tick++){
  const t=tick/30,f=sample(t)
  if(t>17&&t<21.5)assert.ok(!f.players.some(p=>p.mode==='kick'))
  if(t>19)assert.equal(f.prop.tilt,0)
  if(prev)assert.ok(Math.hypot(...f.ball.map((v,i)=>v-prev[i]))<32)
  prev=f.ball
 }
 assert.equal(create({count:3,corner:true})(4.62).prop.target,true)
 assert.equal(create({count:0})(1).ball,undefined)
 assert.equal(create({count:1,corner:true})(1).owner,0)
 assert.equal(create({count:4,rest:true})(1).ball,undefined)
 const loose={ball:[750,642,5],velocity:[-65,20,0]}
 const collect=create({count:3,seed:1,loose})
 assert.deepEqual(collect(0).ball,loose.ball)
 assert.deepEqual(collect(.9).ball,collect(1.1).ball)
 assert.notEqual(collect(1.7).owner,null)
})

test('Cobham chooses the dated session before the preview and ranks players by the actual role',()=>{
 const {schedule,fit,lineup}=require('../web/world-drills.js')
 const days=[
  [11,11,11],[12,10,11],[11,10,11],[10,11,12],[6,11,12],[208,11,302],[203,200,208],
  [203,103,11],[200,6,11],[209,0,11],[13,302,11],[302,14,11],[212,213,11],[200,12,105],[]
 ]
 assert.deepEqual(days.map(d=>schedule(d)),['rest','travel','recovery','travel','sprint','corner','finish',
  'press','wide','pass','warmup','warmup','press','wide','warmup'])
 assert.equal(schedule([208],true),'warmup')
 assert.equal(fit('wide',2),'pass')
 assert.equal(fit('finish',0),'warmup')
 const players=['MC','ST','WBR','AML'].map((k,i)=>({uid:i,profile:{positions:{[k]:20}}}))
 assert.deepEqual(lineup('wide',players).map(p=>p.uid),[3,2,1,0])
 assert.deepEqual(lineup('finish',players).map(p=>p.uid),[1,0,3,2])
 assert.deepEqual(players.map(p=>p.uid),[0,1,2,3])
})

test('Strikers rotate, overlap runs lead to headers or cutbacks, and defenders change roles after a steal',()=>{
 const {create,periods}=require('../web/world-drills.js')
 const {sole}=require('../web/world-training.js')
 for(const drill of ['finish','wide','press']){
  const sample=create({drill,seed:0,count:6,keeper:true})
  const shots=new Set(),scored=new Set(),patterns=new Set()
  for(let i=0;i<6;i++){
   const start=i*periods[drill]
   const f=sample(start+.1)
   patterns.add(f.variant)
   if(drill==='press'){
    const steal=sample(start+f.win+.01)
    assert.equal(steal.owner,f.interceptor)
    assert.equal(steal.story.id,f.interceptor)
    const ready=sample(start+periods.press-.08)
    assert.equal(ready.players[f.loser].x,f.players[f.interceptor].x)
    assert.equal(ready.players[f.interceptor].x,f.players[f.loser].x)
    assert.equal(ready.owner,0)
    continue
   }
   const contact=sample(start+f.shotAt+1e-7)
   shots.add(f.shooter)
   const shooter=contact.players[f.shooter]
   if(drill==='wide'&&f.variant===0){
    assert.ok(shooter.lift>50&&contact.ball[2]>170&&shooter.head>.95)
   }else{
    assert.equal(shooter.mode,'kick')
    assert.ok(Math.hypot(...sole(shooter).map((v,i)=>v-contact.ball[i]))<.01)
   }
   const save=sample(start+f.impact+.02)
   scored.add(!!save.scored)
   if(save.scored)assert.ok(save.net&&save.ball[0]>1500)
   else assert.equal(save.owner,'keeper')
   if(drill==='wide'){
    const fullback=sample(start+2.6).players[1-i%2]
    assert.ok(fullback.x>760&&fullback.y>760)
   }
  }
  assert.equal(patterns.size,3)
  if(drill==='finish')assert.equal(shots.size,3)
  if(drill!=='press'){
   assert.equal(scored.size,2)
   const solo=create({drill,count:3,seed:0,keeper:false})(4)
   assert.equal(solo.target,true)
   assert.equal(solo.keeper,null)
  }
 }
})

test('Cobham motion stays continuous through substitutions, short rosters and quiet days',()=>{
 const {create,capacity,minimum,periods}=require('../web/world-drills.js')
 for(const drill of Object.keys(periods))for(const count of new Set([capacity[drill],minimum[drill]])){
  const sample=create({drill,seed:538,count,keeper:true})
  let prev=sample(0)
  for(let tick=1;tick<=3600;tick++){
   const f=sample(tick/30)
   assert.equal(f.players.length,count)
   for(const [i,p] of f.players.entries()){
    const last=prev.players[i]
    assert.ok(Math.hypot(p.x-last.x,p.y-last.y)<12,drill+' step '+tick)
    for(let j=0;j<i;j++)assert.ok(Math.hypot(p.x-f.players[j].x,p.y-f.players[j].y)>65,drill+' crowd '+tick)
    if(['travel','recovery','rest','warmup'].includes(drill))assert.ok(!['kick','run'].includes(p.mode))
   }
   if(['finish','wide','press'].includes(drill)){
    assert.ok(Math.hypot(...f.ball.map((v,i)=>v-prev.ball[i]))<33,drill+' ball '+tick)
    assert.ok(f.players.filter(p=>p.mode==='kick').length<=1)
   }else assert.equal(f.ball,undefined)
   prev=f
  }
  assert.deepEqual(sample(600),create({drill,seed:538,count,keeper:true})(600))
 }
 const recovery=create({drill:'recovery',count:6})(9)
 assert.ok(recovery.players.some(p=>p.drink)&&recovery.players.some(p=>p.quad))
 assert.equal(create({drill:'rest',count:0})(7).sprinkler,true)
 const travel=create({drill:'travel',count:4})
 assert.deepEqual(travel(19).cases,travel(56).cases)
})

test('Bridge has one crossing per passenger, safe spacing and a clear door in both directions',()=>{
 const {create}=require('../web/world-bridge.js')
 for(const away of [false,true])for(const count of [1,16]){
  const {sample,finish,leave}=create({away,count,seed:472})
  const entries=Array(count).fill(0),exits=Array(count).fill(0)
  let last=sample(0)
  assert.equal(last.bus.door,0)
  for(let i=1;i<=120*30;i++){
   const frame=sample(i/30)
   let ahead
   frame.players.forEach((p,j)=>{
    const prev=last.players[j]
    if(p&&!prev)entries[j]++
    if(!p&&prev)exits[j]++
    if(!p)return
    if(p.step)assert.equal(frame.bus.door,1)
    if(ahead)assert.ok((ahead.distance-p.distance)*(away?-1:1)>=72)
    if(prev)assert.ok(Math.hypot(p.x-prev.x,p.y-prev.y)<6)
    if(prev&&j>0)assert.ok((p.distance-prev.distance)*(away?-1:1)>=0)
    ahead=p
   })
   last=frame
  }
  assert.deepEqual(entries,Array(count).fill(1))
  assert.deepEqual(exits,entries)
  assert.ok(finish<90)
  assert.ok(last.finished)
  if(away){
   assert.ok(leave>finish)
   assert.equal(sample(leave).bus.door,0)
   assert.equal(last.bus,null)
  }else assert.equal(last.bus.door,0)
  assert.notDeepEqual(sample(finish+31).extras,sample(finish+32).extras)
  assert.ok(sample(600).players.every(p=>!p))
 }
})

test('A child raises a scarf, the player doubles back and a second shutter follows the signal',()=>{
 const {create}=require('../web/world-bridge.js')
 const {photo,sample}=create({count:8,rain:true,seed:77})
 const at=t=>sample(photo+t)
 assert.ok(sample(2.81).pub.reach>0)
 assert.equal(sample(2.81).extras[0].wave,0)
 assert.ok(sample(4.43).extras[0].wave>0)
 assert.ok(at(-2.08).child.scarf>.95)
 assert.ok(at(-1.5).players[0].x>at(0).players[0].x+60)
 assert.ok(at(0).parent.umbrella>.9)
 assert.ok(at(1.55).players[0].bend>.8)
 assert.equal(at(1).story,false)
 for(const moment of [1.55,4.11]){
  assert.ok(at(moment).press.flash>.98)
  assert.equal(at(moment).press.camera,1)
 }
 assert.equal(at(2.8).press.signal,1)
 assert.ok(at(2.8).story)
 assert.equal(at(2.8).press.flash,0)
 assert.equal(at(1).players[2].distance,at(4).players[2].distance)
 assert.ok(at(1).players[2].step)
 assert.equal(at(1).players[3],null)
 assert.ok(at(8).child.phone>.9)
 assert.ok(at(8).parent.bend>.45)
 assert.equal(at(14).story,false)
 assert.equal(at(81).press.flash,0)
 assert.deepEqual(at(4),at(4))
 const unknown=create({count:0}).sample(12)
 assert.equal(unknown.bus,null)
 assert.equal(unknown.press.flash,undefined)
})

async function openWorld(t,data){
 const browser=await chromium.launch({executablePath:process.env.QA_BROWSER||undefined})
 t.after(()=>browser.close())
 const p=await browser.newPage({viewport:{width:1152,height:805},offline:true,reducedMotion:'reduce'})
 const errors=[]
 p.on('pageerror',e=>errors.push(e.message))
 p.setDefaultTimeout(9000)
 await p.setContent(page)
 const art={fans:[{role:'fan',handle:'test_fan',name:'팬'},{role:'press',handle:'press',name:'기자'}]}
 for(const key of ['cobham','bridge','bus']){
  art[key]=readFileSync(join(__dirname,'..','web','world-'+key+'.webp')).toString('base64')
 }
 await p.evaluate(({data,art})=>{
  window.worldRequests=[]
  window.chrome.webview={postMessage(q){
   window.worldRequests.push(q)
   if(q==='world-art')receive({world:art})
  }}
  receive(data)
 },{data,art})
 await p.click('[data-page=world]')
 await p.waitForSelector('.cw-panel')
 return {p,errors}
}

test('Bridge remembers the same visit and dialogue across tabs, refreshed lineups and opposite fixtures',async t=>{
 const v=snapshot(2)
 v.save.management={as_of:'2024-11-01'}
 const home=v.save.history.matches[0]
 home.lineup.push({...home.lineup[0]})
 const {p,errors}=await openWorld(t,v)
 const player='.cw-talk[aria-label*="가나다"]'
 const position=()=>p.getAttribute(player,'style')
 const label=()=>p.textContent('.cw-activity')
 assert.equal(await p.locator(player).count(),1)
 assert.match(await label(),/선수단 도착/)
 await p.click('.cw-marks')
 await p.click('.cw-motion')
 await p.waitForSelector('.cw-talk.cw-story[aria-label*="기자"]',{state:'attached'})
 await p.click('.cw-motion')
 await p.click('.cw-talk[aria-label*="기자"]')
 const line=await p.textContent('.cw-line')
 assert.match(line,/첫 장/)
 const before=await position()
 home.lineup.reverse()
 await p.evaluate(x=>receive(x),v)
 assert.equal(await position(),before)
 assert.equal(await p.textContent('.cw-line'),line)
 await p.click('.cw-preview')
 assert.match(await label(),/원정 출발/)
 assert.equal(await p.textContent('.cw-date'),'2024.10.31')
 await p.click('.cw-preview')
 await p.click('[data-page=players]')
 await p.click('[data-page=world]')
 assert.equal(await position(),before)
 assert.equal(await p.textContent('.cw-line'),line)
 v.save.source='another-career.fm'
 await p.evaluate(x=>receive(x),v)
 assert.notEqual(await p.textContent('.cw-line'),line)
 assert.deepEqual(errors,[])
})

test('Companion World picks a healthy specialist for 302 and keeps previews separate from the schedule',async t=>{
 const v=snapshot(1)
 v.save.management={as_of:'2024-11-02',training:{weeks:[{start:'2024-11-02',sessions:[[302,11,105],[10,11,11]]}]}}
 v.save.players[0].management={training:{focus_hint:'코너킥'},medical:{recovery_hint:{type_name_hint:'발목'}}}
 v.save.players[2].management={training:{focus_hint:'코너킥'}}
 const {p,errors}=await openWorld(t,v)
 assert.equal(await p.textContent('.cw-who h3'),'Player C')
 assert.match(await p.textContent('.cw-role'),/코너킥 키커/)
 assert.match(await p.textContent('.cw-activity'),/코너킥 공격/)
 await p.selectOption('.cw-drills select','pass')
 assert.match(await p.textContent('.cw-activity'),/패스 미리보기/)
 await p.selectOption('.cw-drills select','')
 assert.match(await p.textContent('.cw-activity'),/코너킥 공격/)
 await p.selectOption('.cw-drills select','pass')
 v.save.management.as_of='2024-11-03'
 await p.evaluate(x=>receive(x),v)
 assert.equal(await p.inputValue('.cw-drills select'),'')
 assert.match(await p.textContent('.cw-activity'),/회복/)
 assert.deepEqual(errors,[])
})

test('Cobham drill selector follows training changes without overwriting the saved day',async t=>{
 const v=snapshot(1)
 const sessions=[[209,208,11],[100,200,6],[203,103,11],[12,10,11],[11,11,11],[10,11,11]]
 v.save.management={as_of:'2024-11-02',training:{weeks:[{start:'2024-11-02',sessions}]}}
 v.save.players.push(...['ST','MC','AMR','DR','GK'].map((position,i)=>({
  name:'Extra '+position,uid:20+i,team_id:1,position
 })))
 const {p,errors}=await openWorld(t,v)
 const select='.cw-drills select'
 const label=()=>p.textContent('.cw-drills option:checked')
 assert.match(await label(),/일정 · 마무리 시도/)
 assert.equal(await p.textContent('.cw-who h3'),'Extra ST')
 for(const name of ['press','sprint','corner','recovery','travel','rest','wide']){
  await p.selectOption(select,name)
  assert.match(await p.textContent('.cw-activity'),/미리보기/)
  assert.equal(await p.textContent('.cw-date'),'2024.11.02')
  if(name==='rest'){
   assert.equal(await p.locator('.cw-talk').count(),1)
   assert.equal(await p.textContent('.cw-who h3'),'잔디 관리사')
  }
 }
 await p.evaluate(x=>receive(x),v)
 assert.equal(await p.inputValue(select),'wide')
 await p.selectOption(select,'')
 assert.match(await p.textContent('.cw-activity'),/기회 창출 · 마무리 시도/)
 for(const [i,name] of ['측면 공격','압박 수비','이동 준비','휴식','회복'].entries()){
  v.save.management.as_of='2024-11-0'+(3+i)
  await p.evaluate(x=>receive(x),v)
  assert.equal(await label(),'일정 · '+name)
  if(!i)assert.equal(await p.textContent('.cw-who h3'),'Extra AMR')
 }
 assert.deepEqual(errors,[])
})

test('Companion World follows the save, keeps manual scenes for one date and pauses off screen',async t=>{
 const v=snapshot(2)
 v.save.management={as_of:'2024-11-01',training:{weeks:[{start:'2024-11-01',sessions:[[11,11,11],[6,11,11],[11,14,11]]}]}}
 const {p,errors}=await openWorld(t,v)
 const label=()=>p.textContent('.cw-activity')
 const active=()=>p.textContent('.cw-place[aria-pressed=true]')
 assert.match(await active(),/스탬퍼드/)
 assert.match(await label(),/Local vs Visitors/)
 assert.equal(await p.locator('.cw-talk[aria-label*="Player B"]').count(),0)
 assert.equal(await p.locator('.cw-talk[aria-label*="Former player"]').count(),1)
 assert.equal(await p.locator('.cw-panel.cw-paused').count(),1)
 await p.click('.cw-talk[aria-label*="test_fan"]')
 assert.match(await p.textContent('.cw-role'),/SNS 팬/)
 await p.click('.cw-next')
 assert.match(await p.textContent('.cw-role'),/기자/)
 await p.click('.cw-marks')
 assert.equal(await p.locator('.cw-speech:visible').count(),0)
 await p.click('.cw-talk[aria-label*="test_fan"]')
 assert.match(await p.textContent('.cw-role'),/SNS 팬/)
 await p.click('.cw-marks')
 await p.locator('.cw-place').first().click()
 await p.evaluate(x=>receive(x),v)
 assert.match(await active(),/코밤/)
 assert.equal(await p.getAttribute('.cw-follow','aria-pressed'),'false')
 await p.click('.cw-follow')
 assert.match(await active(),/스탬퍼드/)
 v.save.management.as_of='2024-11-02'
 await p.evaluate(x=>receive(x),v)
 assert.match(await active(),/코밤/)
 await p.locator('.cw-place').nth(1).click()
 assert.equal(await p.textContent('.cw-date'),'2024.11.01')
 assert.match(await label(),/최근 경기/)
 v.save.management.as_of='2024-11-03'
 await p.evaluate(x=>receive(x),v)
 assert.equal(await p.getAttribute('.cw-follow','aria-pressed'),'true')
 assert.equal(await p.textContent('.cw-date'),'2024.11.03')
 assert.match(await label(),/상대 미확인/)
 assert.doesNotMatch(await label(),/Visitors/)
 assert.doesNotMatch(await label(),/선수단 도착|원정 출발/)
 assert.equal(await p.locator('.cw-talk[aria-label*="출전 명단"]').count(),0)
 await p.locator('.cw-place').first().click()
 await p.evaluate(()=>{window.worldActor=document.querySelector('.cw-talk')})
 const position=()=>p.evaluate(()=>window.worldActor.style.transform)
 const before=await position()
 await p.click('.cw-motion')
 await p.waitForFunction(old=>window.worldActor.style.transform!==old,before)
 await p.click('.cw-motion')
 const frozen=await position()
 await p.waitForTimeout(150)
 assert.equal(await position(),frozen)
 await p.click('.cw-motion')
 await p.click('[data-page=players]')
 const detached=await position()
 await p.waitForTimeout(150)
 assert.equal(await position(),detached)
 await p.click('[data-page=world]')
 assert.equal(await p.evaluate(()=>window.worldRequests.filter(q=>q==='world-art').length),1)
 assert.deepEqual(errors,[])
})

test('Companion World uses only matched local cutouts and restores sprites on pack changes',async t=>{
 const v=snapshot(1)
 v.save.management={as_of:'2024-12-02'}
 v.save.players[0].management={condition_pct:94,training:{focus_hint:'코너킥'}}
 v.save.players[1].management={medical:{recovery_hint:{type_name_hint:'발목'}}}
 v.save.players[2].identity={relation:'loan_out_candidate'}
 const {p,errors}=await openWorld(t,v)
 assert.equal(await p.textContent('.cw-who h3'),'가나다')
 assert.match(await p.textContent('.cw-role'),/코너킥.*94%/)
 assert.equal(await p.locator('.cw-talk[aria-label*="발목"]').count(),1)
 assert.equal(await p.locator('.cw-talk[aria-label*="Player C"]').count(),0)
 assert.equal(await p.isVisible('.cw-snow'),true)
 const portrait=()=>p.evaluate(()=>document.querySelector('.cw-face canvas').toDataURL())
 const original=await portrait()
 await p.evaluate(()=>{
  const c=document.createElement('canvas')
  c.width=c.height=96
  const g=c.getContext('2d')
  g.fillStyle='#cc7042';g.fillRect(20,5,56,86)
  g.fillStyle='#eabe74';g.fillRect(20,5,56,20)
  window.worldImage=c.toDataURL().split(',')[1]
  receive({face_revision:1,faces:{1:{name:'가나다',cutout:window.worldImage}}})
 })
 await p.waitForFunction(old=>document.querySelector('.cw-face canvas').toDataURL()!==old,original)
 await p.waitForFunction(()=>window.worldRequests.some(q=>q.portrait===1))
 await p.evaluate(()=>receive({face_revision:1,portrait:1,data:window.worldImage}))
 await p.waitForSelector('.cw-face fm-face img')
 await p.evaluate(()=>receive({face_revision:2,faces:{1:{name:'Wrong name',cutout:window.worldImage}}}))
 assert.equal(await portrait(),original)
 assert.equal(await p.locator('.cw-face fm-face img').count(),0)
 for(const [width,height] of [[760,540],[390,820]]){
  await p.setViewportSize({width,height})
  assert.equal(await p.evaluate(()=>['Width','Height'].every(k=>$('page')['scroll'+k]<=$('page')['client'+k])),true)
 }
 await p.evaluate(()=>receive({squad:null,save:null}))
 assert.match(await p.textContent('.cw-activity'),/명단 대기/)
 assert.deepEqual(errors,[])
})

function snapshot(n){
  const players=['가나다','Player B','Player C'].map((name,i)=>({name,uid:i+1,ca:100+i,pa:125,team_id:1}))
  const lineup=[...players,{uid:4,name:'Former player'}].map(({uid,name},i)=>({
    uid,name,played:i!==1,started:i===0,goals:0,assists:0,shots:2,on_target:1,passes:7,completed:6,condition:90
  }))
  const matches=Array.from({length:n},(_,i)=>{
    const us=i%2
    const date=new Date(Date.UTC(2024,10,1-i)).toISOString().slice(0,10)
    const sides=[0,1].map(j=>({name:us===j?'Local':'Visitors',id:us===j?1:2,
      score:j?1:i%3,shots:10,on_target:3,passes:20,completed:18}))
    return {date,us,id:i,competition:'League',goals:[{side:1,scorer:'Player B',minute:12}],tactics:[],lineup,sides}
  })
  return {squad:{players:players.map(p=>({'이름':p.name,'나이':'19'}))},
    save:{players,history:{matches,team_id:1}}}
}

const photo='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
test('Social timeline refreshes from the native watcher and threads fan conversations',async t=>{
  const browser=await chromium.launch({executablePath:process.env.QA_BROWSER||undefined})
  t.after(()=>browser.close())
  const p=await browser.newPage({viewport:{width:1280,height:800},offline:true})
  const errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  p.setDefaultTimeout(3500)
  await p.setContent(page)
  await p.evaluate(()=>{
    window.chrome??={}
    window.requests=[]
    window.chrome.webview={postMessage:v=>window.requests.push(v)}
  })
  const load=v=>p.evaluate(v=>receive(v),v)
  const data=snapshot(2)
  data.save.imported_unix_ms=123
  await load(data)
  await load({face_revision:1,faces:{1:{name:'가나다',cutout:photo}}})
  const el=s=>p.locator(s)
  await el('[data-page=social]').click()
  const calls=()=>p.evaluate(()=>window.requests.filter(x=>x.social))
  assert.deepEqual(await calls(),[{id:1,social:'feed',revision:123}])
  const fans=[{name:'수비 팬',handle:'defence',voice:'무실점을 좋아한다.'},
    {name:'골잡이',handle:'goals',voice:'공격을 좋아한다.'}]
  const event={key:'date-m',date:'2024-11-01',club:'팀 <B>',logo:99,
    game:{opponent:'상대',home:false,competition:'컵',scored:3,conceded:1},
    players:[{uid:1,name:'가나다',goals:2,assists:0}]}
  const local={caption:'승리 <img src=x>',posts:[
    {author:'defence',text:'혼잣말',reply:false,recall:{text:'전에 했던 말',date:'2024-10-01',subject:'시즌 첫 골'}},
    {author:'defence',text:'구단 답글',reply:true}]}
  const threads=[{event,local},{event:{...event,key:'date-a',game:null,transfer:'return'},local},
    {event:{...event,key:'date-t',game:null,sessions:['수비'],recovery:1},local}]
  const feed={threads,fans,model:'test',ready:true,jobs:{'date-m':null,'date-t':'요청 실패'}}
  await load({social:{...feed,id:1}})
  const like=el('[data-so-like]').first()
  const post=await el('.so-post').first().elementHandle()
  await like.press('Enter')
  assert.equal(await like.getAttribute('aria-pressed'),'true')
  assert.ok(await post.evaluate(e=>e.isConnected))
  await el('.so-tabs [data-so-tab=rival]').press('Enter')
  assert.ok(await el('.so-tabs [data-so-tab=rival]').evaluate(b=>b===document.activeElement))
  await el('.so-tabs [data-so-tab=all]').press('Enter')
  assert.match(await el('.so-rail').innerText(),/AI 반응 자동 생성/)
  assert.match(await el('.so-stream').innerText(),/AI 반응 작성 중/)
  assert.equal(await el('.so-error').innerText(),'요청 실패')
  assert.equal(await el('.so-match strong').innerText(),'1 – 3')
  assert.equal(await el('.so-media fm-face img').count(),3)
  assert.equal(await el('#page img[src=x]').count(),0)
  assert.equal(await el('.so-week h3').innerText(),'수비')
  await el('[data-so-replies="date-m-base"]').click()
  assert.equal(await el('.so-replies p').innerText(),'구단 답글')
  await el('.so-replies [data-so-author]').click()
  assert.match(await el('.so-bio').innerText(),/무실점/)
  await el('.so-recall summary').first().click()
  assert.match(await el('.so-recall').first().innerText(),/전에 했던 말/)
  await el('[data-so-back]').click()
  await el('[data-so-tab=moves]').click()
  assert.equal(await el('.so-move b').innerText(),'WELCOME BACK')
  assert.equal(await el('.so-match').count(),0)
  await el('#so-event').selectOption('date-m')
  assert.equal((await calls()).length,1)
  await load({social:{updated:122}})
  assert.equal((await calls()).length,1)
  await load({social:{updated:123}})
  assert.deepEqual((await calls())[1],{social:'feed',id:2,revision:123})
  await load({social:{id:1,error:'stale'}})
  assert.doesNotMatch(await el('#page').innerText(),/stale/)
  threads[0].extra={caption:'후속 글',usage:[111,222],posts:[
    {author:'defence',text:'한 골은 아쉽다'},
    {author:'goals',text:'세 골이면 됐지!',parent:0},
    {author:'defence',text:'그래도 무실점이 좋잖아',parent:1},
    {author:'goals',text:'다음에는 네 골',reply:true},
    {author:'defence',text:'실점도 줄이자',parent:3},
    {author:'goals',text:'그건 동의',parent:4}]}
  await load({social:{...feed,id:2}})
  assert.match(await el('#page').innerText(),/후속 글/)
  assert.equal(await el('[data-so-ai]').count(),0)
  assert.equal(await el('#so-event').inputValue(),'date-m')
  assert.deepEqual(await el('.so-dialogue .so-target span').allTextContents(),['@defence','@goals'])
  await el('[data-so-replies="date-m-ai-p0"]').click()
  assert.equal(await el('.so-dialogue').count(),0)
  await el('[data-so-replies="date-m-ai"]').click()
  await el('[data-so-replies="date-m-ai-p3"]').click()
  assert.deepEqual(await el('.so-dialogue p').allTextContents(),['실점도 줄이자','그건 동의'])
  await el('.so-dialogue [data-so-author=goals]').click()
  assert.deepEqual(await el('.so-stream blockquote').allTextContents(),['한 골은 아쉽다','실점도 줄이자'])
  assert.equal(await el('.so-stream .so-post').count(),3)
  assert.equal(await el('.so-rail [data-so-author=goals] .so-count').innerText(),'3건')
  await el('[data-so-back]').click()
  assert.deepEqual((await calls()).map(x=>x.social),['feed','feed'])
  await el('[data-so-replies="date-m-ai-p0"]').click()
  await el('#so-event').selectOption('')
  for(const width of [930,760,390,320]){
    await p.setViewportSize({width,height:680})
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&$('page').scrollWidth<=$('page').clientWidth+1),'overflow at '+width)
  }
  await load({static:true,...data})
  assert.ok(await el('[data-page=social]').isHidden())
  assert.deepEqual(errors,[])
})

test('SNS separates newsroom predictions, rivals, pressure and rumours from club announcements',async t=>{
  const browser=await chromium.launch({executablePath:process.env.QA_BROWSER||undefined})
  t.after(()=>browser.close())
  const p=await browser.newPage({viewport:{width:1280,height:840},offline:true})
  const errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  p.setDefaultTimeout(4000)
  await p.setContent(page)
  const data=snapshot(2)
  data.save.imported_unix_ms=500
  const fans=['teamdesk','clubcolumn','marketdesk','rival','regular'].map((handle,i)=>({
    name:'계정 '+i,handle,voice:'의견을 나눕니다.',role:i<3?'press':i===3?'rival':'fan'
  }))
  const xi=['GK','DCL','DC','DCR','MR','MCR','MCL','ML','AMC','STCL','STCR']
  const players=xi.map((slot,i)=>({uid:i+1,name:'Player '+i}))
  const threads=[
    {kind:'lineup',kickoff:'2025-01-12',contest:6,slots:xi,alternative:{name:'다른 선수'}},
    {kind:'rumour',games:6,starts:1},{kind:'manager',mood:'out',form:['L','D','L','W','L']}
  ].map(story=>({event:{story,players,key:story.kind,date:'2025-01-10',club:'가상팀'},
    local:{caption:'기자 의견',posts:[{author:'regular',text:'질문'},{author:'rival',text:'원정 팬 의견',parent:0}]}}))
  await p.evaluate(({data,threads,fans})=>{
    window.chrome??={}
    window.chrome.webview={postMessage:()=>{}}
    receive(data)
    navigate('social')
    receive({social:{id:1,ready:true,model:'test',threads,fans,budget:{limit:1000,rate:1800,used:992,blocked:true,held:1}}})
  },{data,threads,fans})
  const el=s=>p.locator(s)
  assert.equal(await el('.so-field .so-spot').count(),11)
  assert.deepEqual(await el('.so-field>div').nth(2).locator('.so-spot small').allTextContents(),['ML','MCL','MCR','MR'])
  assert.match(await el('.so-contest').innerText(),/다른 선수/)
  assert.match(await el('.so-rail').innerText(),/992 \/ 1,000원/)
  assert.match(await el('.so-rail').innerText(),/AI 예산 보호 중/)
  await el('[data-so-tab=club]').click()
  assert.equal(await el('.so-post').count(),0)
  await el('[data-so-tab=press]').click()
  assert.equal(await el('.so-stream .so-press').count(),3)
  await el('[data-so-tab=rival]').click()
  assert.equal(await el('.so-stream .so-rival').count(),3)
  await el('[data-so-tab=manager]').click()
  assert.match(await el('.so-form').innerText(),/경질론 확산/)
  await el('[data-so-tab=moves]').click()
  assert.match(await el('.so-rumour').innerText(),/미확인/)
  await el('.so-rail .so-directory').selectOption('teamdesk')
  assert.match(await el('.so-bio').innerText(),/가상 기자/)
  assert.equal(await el('.so-field').count(),1)
  await el('[data-so-back]').click()
  for(const width of [960,760,390,320]){
    await p.setViewportSize({width,height:720})
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&$('page').scrollWidth<=$('page').clientWidth+1),'overflow at '+width)
  }
  assert.deepEqual(errors,[])
})

test('Verified local stories follow the active match, appear once in SNS and never request generation',async t=>{
  const browser=await chromium.launch({executablePath:process.env.QA_BROWSER||undefined})
  t.after(()=>browser.close())
  const p=await browser.newPage({viewport:{width:1280,height:850},offline:true})
  p.setDefaultTimeout(5000)
  const errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  await p.setContent(page)
  const data=snapshot(3)
  data.save.imported_unix_ms=10
  data.save.source='club 20241031.fm'
  data.save.club_id=1
  const match=data.save.history.matches[0]
  const key=match.date+'-m-'+match.id+'-2-0-1'
  const story={event:key,title:'어느 날의 약속',text:'교체로 다시 두 골',evidence:[1,0],lines:[
    {date:'2024-10-31',handle:'deckchair',name:'소파 감독님',text:'조건을 걸었던 원문'},
    {date:match.date,handle:'deckchair',name:'접이식 의자',text:'오늘부터 개명합니다.'}
  ]}
  data.terraces={stories:{0:story},echoes:{0:{...story,title:'30분 기시감'}},awards:{2024:story},alias:'접이식 의자'}
  data.terraces.archive={branch:1,files:1,saves:1,since:'2024-10-31',games:3,extra:0,pending:false}
  await p.evaluate(data=>{
    window.chrome??={}
    window.sent=[]
    window.chrome.webview={postMessage:m=>window.sent.push(m)}
    receive(data)
  },data)
  const el=s=>p.locator(s)
  assert.match(await el('#detail .stand-note').innerText(),/어느 날의 약속/)
  assert.match(await p.evaluate(()=>Stands.award(save,'2024')),/올해의 박제/)
  assert.equal(await p.evaluate(()=>Stands.award(save,'2023')),'')
  assert.match(await p.evaluate(()=>Stands.paper(games[0])),/올해의 박제/)
  assert.match(await p.evaluate(()=>Stands.rematch({current:games[0],previous:games[1]})),/30분 기시감/)
  assert.equal(await p.evaluate(()=>Stands.rematch({current:games[0],previous:games[2]})),'')
  const thread={event:{key,date:match.date,club:'테스트 팀',logo:99,players:[],game:{opponent:'상대팀',home:true,scored:0,conceded:1,competition:'리그'}},
    local:{caption:'경기 종료',posts:[]},extra:{caption:'분석',posts:[]}}
  const social={threads:[thread],ready:true,fans:[{name:'소파 감독님',handle:'deckchair',voice:'전술에 관심'}]}
  await el('[data-page=social]').click()
  await p.evaluate(social=>receive({social:{...social,id:1}}),social)
  assert.equal(await el('.so-moment').count(),1)
  assert.match(await el('.so-original').innerText(),/조건을 걸었던 원문/)
  assert.match(await el('.so-rail [data-so-author=deckchair]').innerText(),/접이식 의자/)
  await el('#so-event').selectOption(key)
  await el('#page').evaluate(node=>node.scrollTop=125)
  data.save.imported_unix_ms++
  data.save.source='club 20241101.fm'
  Object.assign(data.terraces.archive,{files:2,saves:3,games:4,extra:1,recent:[['club 20241101.fm','2024-11-01'],['club 20241031.fm','2024-10-31']]})
  await p.evaluate(({data,social})=>{receive(data);receive({social:{...social,id:2}})},{data,social})
  assert.match(await el('.so-rail .so-archive').innerText(),/기억 이어짐[\s\S]*파일 2개 · 저장 3회 · 공식전 4경기[\s\S]*이전 저장본에서 1경기 추가/)
  assert.equal(await el('#so-event').inputValue(),key)
  assert.equal(await el('#page').evaluate(node=>node.scrollTop),125)
  await el('.so-moment [data-so-author]').first().click()
  assert.equal(await el('.so-moment').count(),1)
  data.save.imported_unix_ms++
  data.terraces={archive:{branch:2,files:1,saves:1,since:'2024-11-01',games:3,extra:0,pending:false,separate:true}}
  await p.evaluate(({data,social})=>{receive(data);receive({social:{...social,id:3}})},{data,social})
  assert.equal(await el('.so-moment').count(),0)
  assert.match(await el('.so-rail .so-archive').innerText(),/별도 진행/)
  assert.doesNotMatch(await el('.so-rail').innerText(),/접이식 의자/)
  assert.equal(await el('#so-event').inputValue(),'')
  assert.deepEqual(await p.evaluate(()=>sent.filter(m=>m.social).map(m=>m.social)),['feed','feed','feed'])
  assert.deepEqual(errors,[])
})

test('Linked pack uses internal UID and name, reuses portraits, and cannot leak stale photos',async t=>{
  const browser=await chromium.launch({executablePath:process.env.QA_BROWSER||undefined})
  t.after(()=>browser.close())
  const p=await browser.newPage({viewport:{width:900,height:640},offline:true})
  const errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  p.setDefaultTimeout(4000)
  await p.setContent(page)
  const load=v=>p.evaluate(v=>receive(v),v)
  const el=s=>p.locator(s)
  const data=snapshot(2)
  data.save.players.push({name:'Future',uid:5,ca:130,pa:170,identity:{baseline:false,relation:'future_link_candidate'}})
  await p.evaluate(()=>{
    window.chrome??={}
    window.requests=[]
    window.chrome.webview={postMessage:v=>window.requests.push(v)}
  })
  await load(data)
  await el('[data-page=players]').click()
  assert.equal(await el('#count').textContent(),'3')
  const faces={1:{name:'가나다',cutout:photo},2:{name:'Wrong',cutout:photo},5:{name:'Future',cutout:photo}}
  await load({face_revision:1,faces})
  assert.equal(await el('#table fm-face img').count(),1)
  assert.equal(await el('[data-select="uid-2"] img').count(),0)
  await el('#group').selectOption('faces')
  assert.equal(await el('#count').textContent(),'2')
  await el('tr[data-select="uid-5"] td').nth(1).click()
  await p.waitForFunction(()=>window.requests.some(r=>r.portrait===5))
  assert.match(await el('#player .bio').innerText(),/합류 예정 후보/)
  await load({face_revision:1,portrait:5,data:photo})
  await el('.bio img').waitFor()
  await el('#profileName').click()
  await el('#mdCard img').waitFor()
  assert.equal(await el('.md-jersey').isVisible(),false)
  assert.equal(await p.evaluate(()=>window.requests.filter(r=>r.portrait===5).length),1)
  await el('#mdNext').click()
  await p.waitForFunction(()=>window.requests.some(r=>r.portrait===1))
  await load({face_revision:2,faces:{1:faces[1]}})
  await load({face_revision:1,portrait:1,data:photo})
  assert.equal(await el('#mdCard img').count(),0)
  assert.ok(await el('.md-jersey').isVisible())
  await el('#mdClose').click()
  await el('[data-page=match]').click()
  await el('[data-detail=lineup]').click()
  assert.equal(await el('#sheet button[data-player] img').count(),1)
  await load({face_revision:3,faces:{}})
  assert.equal(await el('#sheet button[data-player] img').count(),0)
  assert.deepEqual(errors,[])
})

test('Stadium, player scales and season chart work offline with keyboard and pointer',async t=>{
 const browser=await chromium.launch({executablePath:process.env.QA_BROWSER||undefined})
 t.after(()=>browser.close())
 const p=await browser.newPage({viewport:{width:1280,height:810},offline:true,reducedMotion:'reduce'})
 const errors=[]
 p.on('pageerror',e=>errors.push(e.message))
 p.setDefaultTimeout(4500)
 await p.setContent(page)
 const data=snapshot(4)
 data.save.players[0].pa=null
 const games=data.save.history.matches
 games[0].competition='Cup'
 games[1].goals.unshift({side:0,scorer:'Player A',minute:5})
 games[3].sides[0].name='Old <img src=x>'
 await p.evaluate(v=>receive({static:true,...v}),data)
 const el=s=>p.locator(s)
 const width=await el('.board').evaluate(async e=>{
  const style=getComputedStyle(e,'::before')
  const img=new Image()
  img.src=style.backgroundImage.match(/data:image\/jpeg;base64,[\w+/=]+/)[0]
  await img.decode()
  return [img.naturalWidth,style.animationName]
 })
 assert.ok(width[0]>1000)
 assert.equal(width[1],'none')
 await t.test('Blue follows our team without moving the home score',async()=>{
  const colors=(selector,property='color')=>el(selector).evaluateAll((nodes,key)=>nodes.map(n=>getComputedStyle(n)[key]),property)
  const backdrop=()=>el('.board').evaluate(e=>getComputedStyle(e,'::before').transform)
  assert.equal(await backdrop(),'none')
  assert.deepEqual(await colors('.board .kit'),[blue,red])
  await el('.game').nth(1).click()
  assert.equal(await backdrop(),'matrix(-1, 0, 0, 1, 0, 0)')
  assert.deepEqual(await el('.club h2').allInnerTexts(),['Visitors','Local'])
  assert.deepEqual(await colors('.board .kit'),[red,blue])
  assert.deepEqual(await colors('.scorers svg'),[red,blue])
  await el('[data-detail=duel]').click()
  const meterColors=()=>colors('.vs + .meter i','backgroundColor')
  assert.deepEqual(await meterColors(),[red,blue])
  await el('.game').first().click()
  assert.equal(await backdrop(),'none')
  assert.deepEqual(await meterColors(),[blue,red])
 })
 await el('[data-page=players]').click()
 assert.equal(await el('tr[data-select=uid-1] .pa').count(),0)
 assert.equal(await el('tr[data-select=uid-1] .ca').evaluate(e=>e.style.getPropertyValue('--filled')),'50%')
 assert.equal(await el('tr[data-select=uid-2] .pa').evaluate(e=>e.style.getPropertyValue('--filled')),'62.5%')
 assert.ok(await el('.bio .kit').isVisible())
 await el('[data-page=season]').click()
 await el('#sn-league').selectOption('League')
 const chart=el('#sn-plot')
 const point=el('.sn-point')
 assert.equal(await chart.getAttribute('aria-valuemax'),'3')
 assert.match(await point.innerText(),/3경기 · 4골/)
 await chart.press('Home')
 assert.match(await point.innerText(),/Old <img src=x> 0 – 1 Local/)
 assert.equal(await point.locator('img').count(),0)
 assert.match(await chart.getAttribute('aria-valuetext'),/1경기 · 1골/)
 await chart.press('ArrowRight')
 assert.match(await point.innerText(),/2경기 · 3골/)
 await chart.press('End')
 assert.match(await point.innerText(),/3경기 · 4골/)
 const box=await chart.boundingBox()
 await p.mouse.move(box.x+box.width/3,box.y+box.height/2)
 assert.equal(await chart.getAttribute('aria-valuenow'),'1')
 await el('#sn-league').selectOption('Cup')
 assert.equal(await chart.count(),0)
 assert.match(await point.innerText(),/1경기 · 0골/)
 assert.deepEqual(errors,[])
})

test('A save refresh replaces the open squad without another HTML export',async t=>{
  const browser=await chromium.launch({executablePath:process.env.QA_BROWSER||undefined})
  t.after(()=>browser.close())
  const p=await browser.newPage({viewport:{width:900,height:640},offline:true})
  const errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  p.setDefaultTimeout(4000)
  await p.setContent(page)
  const load=v=>p.evaluate(v=>receive(v),v)
  const el=s=>p.locator(s)
  const data=snapshot(2)
  data.save.club_id=1
  await load(data)
  await el('[data-page=players]').click()
  assert.equal(await el('#count').textContent(),'3')
  data.squad.save_uids=[1,2,3,9]
  data.squad.players.push({'이름':'New signing','나이':'17','포지션':'DC'})
  data.save.players.push({name:'New signing',uid:9,team_id:2,ca:119,pa:175,
    identity:{baseline:false,relation:'other_squad_candidate'}})
  await load(data)
  assert.equal(await el('#count').textContent(),'4')
  assert.match(await el('#abilityHint').textContent(),/명단·CA·PA 자동 갱신/)
  await el('tr[data-select="uid-9"] td').nth(1).click()
  assert.match(await el('#player .bio').innerText(),/산하 선수단.*17세/)
  assert.match(await el('#player .ability').innerText(),/119[\s\S]*175/)
  data.squad.players.shift()
  data.squad.save_uids.shift()
  data.save.players.shift()
  await load(data)
  assert.equal(await el('#count').textContent(),'3')
  assert.equal(await el('tr[data-select="uid-1"]').count(),0)
  assert.deepEqual(errors,[])
})

test('Roster warnings stay local, dismiss per export and only send a confirmed offer ID',async t=>{
  const browser=await chromium.launch({executablePath:process.env.QA_BROWSER||undefined})
  t.after(()=>browser.close())
  const p=await browser.newPage({viewport:{width:760,height:540},offline:true})
  const errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  p.setDefaultTimeout(3000)
  await p.setContent(page)
  await p.evaluate(()=>{
    window.chrome??={}
    window.sent=[]
    window.chrome.webview={postMessage:v=>window.sent.push(v)}
  })
  const load=v=>p.evaluate(v=>receive(v),v)
  const el=s=>p.locator(s)
  const click=s=>el(s).first().click()
  await load(snapshot(2))
  const r={state:'collecting',sampled_unix_ms:Date.now(),history_error:'history error',
    sources:{html_revision:1,html_warning:'과거 명단 <img src=x>',html_file:'old.html'}}
  await load(r)
  assert.equal(await el('#warning').innerText(),'history error')
  await click('[data-page=season]')
  assert.doesNotMatch(await el('#warning').innerText(),/과거 명단/)
  await click('[data-page=players]')
  await p.evaluate(()=>{window.sent=[]})
  assert.match(await el('#rosterText').innerText(),/과거 명단 <img/)
  assert.equal(await el('#rosterNotice img').count(),0)
  assert.ok(await el('#applyRoster').isHidden())
  await click('#dismissRoster')
  await load(r)
  await click('[data-page=match]')
  await click('[data-page=players]')
  assert.ok(await el('#rosterNotice').isHidden())
  await click('#showRosterNotice')
  assert.ok(await el('#rosterNotice').isVisible())
  await click('#dismissRoster')
  r.sources={html_revision:2,html_warning:'일부 명단',html_offer:{id:2,file:'<new>.html',players:2}}
  await load(r)
  assert.ok(await el('#rosterNotice').isVisible())
  await click('#applyRoster')
  assert.match(await el('#rosterText').innerText(),/<new>.html.*2명.*3명/)
  await click('#dismissRoster')
  assert.deepEqual(await p.evaluate(()=>window.sent),[])
  await click('#applyRoster')
  r.sources.html_revision=3
  r.sources.html_offer.id=3
  await load(r)
  assert.match(await el('#applyRoster').innerText(),/최신 전체/)
  await p.setViewportSize({width:390,height:630})
  await click('#applyRoster')
  assert.ok(await p.evaluate(()=>document.body.scrollWidth<=innerWidth))
  await click('#applyRoster')
  assert.ok(await el('#applyRoster').isDisabled())
  assert.deepEqual(await p.evaluate(()=>window.sent),[{replace_roster:3}])
  await load({roster_busy:true})
  assert.ok(await el('#applyRoster').isEnabled())
  await load({...r,sources:{}})
  assert.ok(await el('#rosterNotice').isHidden())
  assert.equal(await el('#warning').innerText(),'history error')
  await load({...snapshot(2),static:true})
  await load(r)
  assert.ok(await el('#rosterNotice').isHidden())
  assert.deepEqual(errors,[])
})

test('Dashboard keyboard, snapshot and layout regressions',async t=>{
  const browser=await chromium.launch({executablePath:process.env.QA_BROWSER||undefined})
  t.after(()=>browser.close())
  const p=await browser.newPage({viewport:{width:760,height:540},offline:true,reducedMotion:'reduce'})
  const issues=[]
  p.on('pageerror',e=>issues.push(e.message))
  p.on('request',r=>issues.push(r.url()))
  p.setDefaultTimeout(4000)
  await p.setContent(page)
  const load=data=>p.evaluate(v=>receive(v),data)
  const el=s=>p.locator(s)
  const click=s=>el(s).first().click()
  const press=k=>p.keyboard.press(k)
  const active=s=>p.evaluate(sel=>document.activeElement.matches(sel),s)
  const key=()=>el('.game[aria-pressed=true]').getAttribute('data-match')

  await t.test('Tab skips the full list and every score is home first',async()=>{
    for(const n of [67,200]){
      await load(snapshot(n))
      await el('#limit').focus()
      await press('Tab')
      assert.ok(await active('.game'))
      await press('Tab')
      assert.ok(await active('#openMatchday'))
      await press('Tab')
      assert.ok(await active('#playGoals'))
      await press('Tab')
      assert.ok(await active('[data-detail=numbers]'))
    }
    const above=await el('.metric summary').evaluateAll(rows=>rows.filter(row=>
      row.getBoundingClientRect().bottom<=document.getElementById('detail').getBoundingClientRect().bottom).length)
    assert.ok(above>=4)
    assert.equal(await el('#compact').getAttribute('aria-pressed'),'true')
    assert.ok(await el('#scorers').isHidden())
    await click('#toggleGoals')
    assert.ok(await el('#scorers').isVisible())
    await click('#toggleGoals')
    await click('#compact')
    assert.ok(await el('#scorers').isVisible())
    await click('#compact')
    assert.match(await el('.metric summary').first().getAttribute('aria-label'),/이번 .*직전 평균 .*차이 .*유효 .*전체/)
    await click('[data-detail=form]')
    for(let i=0;i<6;i++){
      await el('.game').nth(i).click()
      for(const selector of ['.game[aria-pressed=true]','.final','.recent:first-of-type']){
        const score=el(selector+' .result').first()
        assert.equal(await score.innerText(),`${i%3} – 1`)
        assert.equal(await score.locator('b').innerText(),String(i%2?1:i%3))
      }
    }
  })

  await t.test('Nested sample visits restore the original control and handle missing games',async()=>{
    await click('[data-detail=numbers]')
    await el('#league').selectOption('League')
    await el('#venue').selectOption('1')
    await el('#limit').selectOption('5')
    const positions=[]
    for(const id of ['shots','against']){
      const sel=`[data-metric="${id}"]`
      await click(sel+' summary')
      const link=el(sel+' .sample button').last()
      await link.focus()
      positions.push([await key(),await link.getAttribute('data-match'),await el('#detail').evaluate(e=>e.scrollTop)])
      await press('Enter')
    }
    for(const [game,target,top] of positions.reverse()){
      await click('#backCompare')
      assert.equal(await key(),game)
      assert.ok(await active(`details[open] .sample button[data-match="${target}"]`))
      assert.equal(await el('#detail').evaluate(e=>e.scrollTop),top)
      assert.deepEqual(await el('.tools select').evaluateAll(xs=>xs.map(e=>e.value)),['League','1','5'])
    }
    await press('Enter')
    const data=snapshot(200)
    data.save.history.matches.splice(5,1)
    await load(data)
    await click('#backCompare')
    assert.match(await el('#warning').innerText(),/비교하던 경기/)
  })

  await t.test('Korean text, caret and selection survive new data and IME composition',async()=>{
    await click('[data-page=players]')
    await el('#group').selectOption('prospect')
    await click('[data-sort=name]')
    await el('#query').fill('가나')
    assert.ok(await p.evaluate(()=>{
      const q=document.getElementById('query')
      q.setSelectionRange(0,1,'backward')
      for(let i=1;i<=10;i++){
        receive({squad,save:{...save,imported_unix_ms:i}})
        if(document.activeElement!==q||q.selectionStart!==0||q.selectionEnd!==1||q.selectionDirection!=='backward')return false
      }
      q.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}))
      receive({squad,save:{...save,imported_unix_ms:11}})
      if(save.imported_unix_ms!==10)return false
      q.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}))
      return save.imported_unix_ms===11 && q.value==='가나' && document.activeElement===q
    }))
  })

  await t.test('Match profiles and return do not replace the roster search or sort',async()=>{
    await click('[data-page=match]')
    await click('[data-detail=lineup]')
    for(let i=0;i<10;i++){
      const uid=i%4+1, button=`[data-player="uid-${uid}"]`
      await el(button).focus()
      await press('Enter')
      assert.ok(await active('#profileName'))
      assert.equal(await el('.appearance .line b').first().innerText(),uid===1?'선발':uid===2?'미출전':'교체')
      assert.ok(await el('.appearance .line').first().evaluate(e=>e.getBoundingClientRect().bottom<=innerHeight))
      assert.equal(await el('.ability').count(),uid===4?0:1)
      await press('Tab')
      assert.ok(await active('#backMatch'))
      await press('Enter')
      assert.ok(await active(button))
    }
    await click('[data-page=players]')
    assert.equal(await el('#query').inputValue(),'가나')
    assert.equal(await el('#group').inputValue(),'prospect')
    assert.equal(await el('[aria-sort=ascending] button').getAttribute('data-sort'),'name')
    await el('#query').fill('')
  })

  await t.test('All ten sort controls remain exposed in both tab directions',async()=>{
    for(const width of [320,390,760]){
      await p.setViewportSize({width,height:844})
      await el('#table').evaluate(e=>e.scrollLeft=0)
      await el('[data-sort=name]').focus()
      for(let i=0;i<10;i++){
        const visible=await el('[data-sort]').nth(i).evaluate(e=>{
          const r=e.getBoundingClientRect()
          return e===document.activeElement && [r.left+1,r.right-1].every(x=>
            e.contains(document.elementFromPoint(x,r.top+r.height/2)))
        })
        assert.ok(visible,`sort ${i} obscured at ${width}`)
        if(i===9)break
        await press('Tab')
      }
      for(let i=8;i>=0;i--){
        await press('Shift+Tab')
        assert.ok(await el('[data-sort]').nth(i).evaluate(e=>{
          const r=e.getBoundingClientRect()
          return e===document.activeElement && e.contains(document.elementFromPoint(r.left+1,r.top+8))
        }),`reverse sort ${i} obscured at ${width}`)
      }
    }
  })

  await t.test('10 source updates preserve heading and scroll, old boards stay labelled',async()=>{
    await p.setViewportSize({width:760,height:540})
    await click('#connection')
    const heading=await el('.source h1').elementHandle()
    const pos=await el('.source').evaluate(e=>{e.scrollTop=120;return e.scrollTop})
    const state={state:'collecting',expires_unix_ms:Date.now()+60000,screen:{},
      observed:{score:[2,0],home:'Local',away:'Visitors',last_seen_unix_ms:1}}
    for(let i=1;i<=10;i++)await load({...state,last_success_unix_ms:i*1000})
    assert.ok(await heading.evaluate(h=>h.isConnected))
    assert.equal(await el('.source').evaluate(e=>e.scrollTop),pos)
    await click('[data-page=live]')
    assert.match(await el('#connectionLabel').innerText(),/전광판 대기/)
    assert.equal(await el('#liveScore').innerText(),'2 – 0')
    const board=await el('.board').elementHandle()
    await load({...state,screen:{board:{}},observed:{...state.observed,
      shots:{values:[5,0],observed_unix_ms:10},score:[3,0],score_changes:[{clock:'30',score:[3,0]}]}})
    assert.ok(await board.evaluate(e=>e.isConnected))
    assert.equal(await el('#liveScore').innerText(),'3 – 0')
    assert.equal(await el('#changes .line b').innerText(),'3 – 0')
    assert.deepEqual(await el('#shots strong').allInnerTexts(),['5','0'])
    assert.deepEqual(await el('#possession strong').allInnerTexts(),['—','—'])
    assert.match(await el('#connectionLabel').innerText(),/전광판 감지/)
    await load({...state,expires_unix_ms:1})
    assert.match(await el('#connectionLabel').innerText(),/갱신 지연/)
  })

  await t.test('Live formation archives stay selected through scoreboard updates',async()=>{
    const point={name:'4-4-2',clock:'12:00',score:[1,0],observed_unix_ms:1000,metrics:{shots:[3,2]}}
    const prior={home:'Local',away:'Guests',first_seen_unix_ms:900,last_seen_unix_ms:2000,
      score:[1,1],shots:{values:[5,6],observed_unix_ms:2000},formations:[[point],[]]}
    await load({observed_history:[prior]})
    await el('#observation').selectOption('900')
    assert.match(await el('#homeShape').innerText(),/4-4-2 · 12:00/)
    await load({state:'collecting',observed:{home:'Blue',away:'Red',score:[0,0],last_seen_unix_ms:3000}})
    assert.equal(await el('#boardHeading').innerText(),'보관한 전광판')
    assert.deepEqual((await el('#shapeObservations tbody td').allInnerTexts()).slice(1),['4-4-2','0 – 1','2 – 4','—','—'])
    await el('#observation').selectOption('')
    assert.equal(await el('#home').innerText(),'Blue')
    assert.equal(await el('#shapeObservations tbody').count(),0)
  })

  await t.test('Formation changes, team switch, profile return and unavailable records',async()=>{
    const data=snapshot(5)
    const a={name:'4-4-2',roles:'DL DC DC DR ML MC MC MR ST ST'.split(' ')}
    const b={name:'4-1-4-1',roles:'DL DC DC DR DM ML MC MC MR ST'.split(' ')}
    for(const f of data.save.history.matches){
      f.formations=[{opening:b,closing:a,changes:[]},{opening:a,closing:a,reconciled:true,
        changes:[{minute:49,shape:b,tactic:'<wide>'},{minute:75,shape:a}]}]
      f.lineup[0].starting_role='DC'
      f.lineup[0].off_minute=49
    }
    await load(data)
    await click('[data-page=match]')
    await el('#venue').selectOption('1')
    await el('.game').last().click()
    await click('[data-detail=tactics]')
    assert.equal(await el('#shapeSide1').getAttribute('aria-pressed'),'true')
    assert.equal(await el('.shape-field .outfield').first().evaluate(e=>getComputedStyle(e).fill),blue)
    assert.equal(await el('.shape-field text').count(),22)
    assert.equal(await el('#phase1 .preset').textContent(),'<wide>')
    await el('#phase1').focus()
    await press('Enter')
    assert.deepEqual(await el('.shape-field figcaption b').allInnerTexts(),['4-4-2','4-1-4-1'])
    await click('.position-log summary')
    await click('.position-log button')
    await click('#backMatch')
    assert.ok(await active('.position-log button'))
    assert.equal(await el('#phase1').getAttribute('aria-pressed'),'true')
    await click('#showClosing')
    assert.equal(await el('.shape-field figcaption b').last().innerText(),'4-4-2')
    await click('#shapeSide0')
    assert.equal(await el('.shape-field .outfield').first().evaluate(e=>getComputedStyle(e).fill),red)
    assert.equal(await el('.phase strong').count(),0)
    assert.match(await el('.phase-list').innerText(),/변경 시점/)
    await load(snapshot(5))
    assert.match(await el('#sheet').innerText(),/선발 배치를 확인하지 못했습니다/)
  })

  await t.test('All competitions show names, ground, accessible scores and local UID logos',async()=>{
    const data=snapshot(4)
    const pixel='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
    data.logos={clubs:{71:pixel,72:pixel,73:pixel},competitions:{71:pixel}}
    const comps=['English Premier League','UEFA Champions League','Test <Cup>','Friendly']
    for(const [i,g] of data.save.history.matches.entries()){
      g.competition=comps[i]
      g.competition_uid=71+i
      g.sides[g.us].club_uid=71
      if(i<2)g.sides[1-g.us].club_uid=72+i
    }
    await load(data)
    await el('#league').selectOption('')
    await el('#venue').selectOption('')
    await click('.game')
    assert.deepEqual(await el('.competition').allInnerTexts(),['EPL','UCL','Test <Cup>','친선'])
    assert.match(await el('.game').first().getAttribute('aria-label'),/English Premier League.*홈 0 대 원정 1/)
    assert.deepEqual(await el('.game .ground').allInnerTexts(),['홈','원정','홈','원정'])
    const ids=selector=>el(selector).evaluateAll(xs=>xs.map(x=>Number(x.dataset.uid)))
    assert.deepEqual(await ids('.rival img'),[72,73])
    assert.equal(await el('.rival svg').count(),2)
    assert.deepEqual(await ids('.club img'),[71,72])
    assert.deepEqual(await ids('.competition-mark'),[71])
    await p.evaluate(()=>Promise.all(Array.from(document.images,img=>img.decode())))
    await press('ArrowDown')
    assert.deepEqual(await ids('.club img'),[73,71])
    assert.equal(await el('.competition-mark').count(),0)
    await p.setViewportSize({width:1400,height:880})
    assert.deepEqual(await el('.competition').allInnerTexts(),['프리미어 리그','챔피언스 리그','Test <Cup>','친선 경기'])
    await el('#league').selectOption('Test <Cup>')
    assert.equal(await el('.game').count(),1)
    assert.equal(await el('.competition').innerText(),'Test <Cup>')
    assert.equal(await el('.club svg').count(),1)
    await load(snapshot(3))
    assert.equal(await el('.game img,.board img').count(),0)
    assert.equal(await el('.game .competition').count(),3)
  })
  assert.deepEqual(issues,[])
})

test('Youth ratings require a native preview and a separate request to write a copy',async t=>{
 const browser=await chromium.launch({executablePath:process.env.QA_BROWSER||undefined})
 t.after(()=>browser.close())
 const p=await browser.newPage({viewport:{width:760,height:540},offline:true})
 const issues=[]
 p.on('request',r=>issues.push(r.url()))
 p.on('pageerror',e=>issues.push(e.message))
 await p.evaluate(()=>{
  window.chrome??={}
  window.requests=[]
  window.chrome.webview={addEventListener(){},postMessage(value){window.requests.push(value)}}
 })
 await p.setContent(page)
 const load=v=>p.evaluate(x=>receive(x),v)
 const requests=()=>p.evaluate(()=>window.requests)
 const el=s=>p.locator(s)
 const dialog=el('#youthDialog')
 const preview={source:'<test>.fm',date:'2025-02-03',applied:20,editable:true,
   nations:[{name:'<Example>',uid:123,base:163,before:130},{name:'대한민국',uid:101,base:110,before:88},
    ...Array.from({length:120},(_,i)=>({name:'테스트 '+i,uid:200+i,base:100,before:80}))],
   locked:[{name:'고정',uid:501,base:0,before:0}]}
 const korea=el('input[aria-label="대한민국 사본 평점"]')
 const first=el('#youthRows tr:first-child input')
 const show=async(ticket,value=preview)=>{
  await el('#openYouth').click()
  assert.ok(await el('#youthCopy').isHidden())
  await load({youth:{preview:value,ticket}})
 }
 await load(snapshot(3))
 await el('[data-page=players]').click()
 assert.deepEqual(await requests(),[])
 await show(42)
 assert.deepEqual(await requests(),[{youth:'preview'}])
 assert.equal(await el('#youthRows tr:first-child td:first-child').innerText(),'<Example>')
 assert.equal(await el('#youthRows tr:last-child input').count(),0)
 assert.equal(await el('#youthApplied').innerText(),'현재 20% 하향')
 assert.equal(await el('#youthSource').innerText(),'<test>.fm · 2025-02-03 저장')
 assert.equal(await first.inputValue(),'130')
 assert.equal(await el('#youthRate').inputValue(),'20')
 assert.ok(await el('#youthCopy').isDisabled())
 assert.ok(await dialog.evaluate(d=>d.scrollWidth<=d.clientWidth && d.scrollHeight<=d.clientHeight))
 await el('#youthRate').fill('51')
 assert.ok(await el('#youthApply').isDisabled())
 await el('#youthRate').fill('27')
 await el('#youthApply').click()
 assert.equal(await first.inputValue(),'119')
 assert.equal(await korea.inputValue(),'80')
 await el('#youthSearch').fill('한국')
 assert.equal(await el('#youthRows tr:visible').count(),1)
 await korea.fill('0')
 assert.ok(await el('#youthCopy').isDisabled())
 await korea.fill('201')
 assert.ok(await el('#youthCopy').isDisabled())
 await korea.fill('90.5')
 assert.ok(await el('#youthCopy').isDisabled())
 await korea.fill('125')
 assert.ok(await el('#youthCopy').isEnabled())
 await el('#youthSearch').fill('')
 await el('#youthChanged').check()
 assert.equal(await el('#youthRows tr:visible').count(),122)
 await el('#youthUndo').click()
 assert.equal(await korea.inputValue(),'88')
 assert.equal(await first.inputValue(),'130')
 assert.ok(await el('#youthCopy').isDisabled())
 await p.keyboard.press('Escape')
 assert.ok(await dialog.isHidden())
 assert.deepEqual(await requests(),[{youth:'preview'}])
 await show(43)
 await el('#youthRate').fill('30')
 await el('#youthRate').press('Enter')
 assert.equal(await first.inputValue(),'114')
 await el('button[aria-label="대한민국 기본값 복원"]').click()
 assert.equal(await korea.inputValue(),'110')
 await el('#youthCopy').click()
 assert.deepEqual((await requests()).at(-1),{youth:'copy',ticket:43,percent:30,edits:[{uid:101,rating:110}]})
 assert.ok(await el('#youthCopy').isDisabled())
 await p.keyboard.press('Escape')
 assert.ok(await dialog.isVisible())
 await load({youth:{error:'저장본이 바뀌었습니다'}})
 assert.ok(await el('#youthCopy').isHidden())
 await el('#youthRetry').click()
 await load({youth:{preview:{...preview,applied:null},ticket:44}})
 assert.equal(await el('#youthApplied').innerText(),'현재 개별 설정')
 assert.equal(await el('#youthRate').inputValue(),'')
 await korea.fill('100')
 await el('#youthCopy').click()
 assert.deepEqual((await requests()).at(-1),{youth:'copy',ticket:44,percent:null,edits:[{uid:101,rating:100}]})
 await load({youth:{file:'Youth-Custom-test.fm'}})
 assert.match(await el('#youthStatus').innerText(),/Companion.*Youth-Custom-test.fm/)
 assert.ok(await el('#youthCopy').isHidden())
 await el('#youthClose').click()
 await show(45)
 await el('#youthSearch').fill('한국')
 await el('#youthReset').click()
 assert.equal(await first.inputValue(),'163')
 assert.equal(await korea.inputValue(),'110')
 assert.equal(await el('#youthCount').innerText(),'122곳 변경')
 await el('#youthCopy').click()
 assert.deepEqual((await requests()).at(-1),{youth:'copy',ticket:45,percent:0,edits:[]})
 await load({youth:{file:'Youth-Default-test.fm'}})
 await el('#youthClose').click()
 await show(46,{...preview,applied:0,editable:false})
 assert.ok(await el('#youthCopy').isHidden())
 assert.equal(await el('#youthRows input').count(),0)
 assert.match(await el('#youthStatus').innerText(),/조회만/)
 await el('#youthClose').click()
 await el('[data-page=match]').click()
 await load({...snapshot(3),static:true})
 await el('[data-page=players]').click()
 assert.equal(await el('#openYouth').count(),0)
 assert.deepEqual(issues,[])
})

test('Desktop font preview, cancellation, acknowledgement and reset',async t=>{
  const browser=await chromium.launch({executablePath:process.env.QA_BROWSER||undefined})
  t.after(()=>browser.close())
  const p=await browser.newPage({viewport:{width:760,height:540},offline:true})
  const errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  p.on('request',r=>errors.push(r.url()))
  p.setDefaultTimeout(8000)
  await p.evaluate(()=>{
    window.chrome??={}
    window.fontRequests=[]
    window.chrome.webview={addEventListener(){},postMessage(value){window.fontRequests.push(value)}}
  })
  await p.setContent(page)
  const el=s=>p.locator(s)
  const click=s=>el(s).first().click()
  const load=v=>p.evaluate(x=>receive(x),v)
  const chosen=()=>p.evaluate(()=>document.documentElement.style.getPropertyValue('--chosen-font'))
  const requests=()=>p.evaluate(()=>window.fontRequests)
  const search=n=>el('#fontSearch').fill(n)
  const options=['Example','Noto Serif KR','맑은 고딕','Noto Sans KR','KoPub돋움체 Medium','<Fake&Name>']
  await load({font_options:options,font_family:'Removed'})
  await load(snapshot(20))
  assert.equal(await chosen(),'')
  await click('.game')
  await click('[data-detail=duel]')
  await click('#fontButton')
  assert.deepEqual((await el('#fontList span').allTextContents()).slice(0,5),['기본 글꼴',options[3],options[2],options[4],options[1]])
  assert.ok((await el('#fontList span').allTextContents()).includes(options[5]))
  await search('no such font')
  assert.equal(await el('#fontApply').isDisabled(),true)
  await search('맑은고딕')
  await load(snapshot(20))
  assert.equal(await el('#fontSearch').inputValue(),'맑은고딕')
  assert.equal(await el('#fontName').textContent(),'맑은 고딕')
  await p.keyboard.press('Escape')
  await el('#fontDialog').waitFor({state:'hidden'})
  assert.equal(await chosen(),'')
  assert.deepEqual(await requests(),[])
  assert.equal(await el('[data-detail=duel]').getAttribute('aria-pressed'),'true')
  await click('#fontButton')
  await search('noto sans')
  await p.keyboard.press('ArrowDown')
  await p.keyboard.press('Enter')
  assert.deepEqual(await requests(),[{font_family:'Noto Sans KR'}])
  assert.equal(await chosen(),'')
  await load({font_saved:false,font_family:'Noto Sans KR'})
  assert.ok(await el('#fontNotice').isVisible())
  assert.equal(await chosen(),'')
  await click('#fontApply')
  await load({font_saved:true,font_family:'Noto Sans KR'})
  assert.match(await chosen(),/^"Noto Sans KR", "FM20 Local /)
  for(const s of ['body','.opp b','.final .result','#league']){
    assert.match(await el(s).first().evaluate(x=>getComputedStyle(x).fontFamily),/^"Noto Sans KR"/)
  }
  await click('#fontButton')
  await click('#fontReset')
  await click('#fontCancel')
  assert.match(await chosen(),/^"Noto Sans KR", "FM20 Local /)
  await click('#fontButton')
  await click('#fontReset')
  await click('#fontApply')
  await load({font_saved:true,font_family:''})
  assert.equal(await chosen(),'')
  assert.deepEqual((await requests()).at(-1),{font_family:''})
  assert.deepEqual(errors,[])
})

test('Saved goal replay stays inside the selected scoreboard',async t=>{
  const browser=await chromium.launch({executablePath:process.env.QA_BROWSER||undefined})
  t.after(()=>browser.close())
  const p=await browser.newPage({viewport:{width:1400,height:900},offline:true,reducedMotion:'no-preference'})
  const issues=[]
  p.on('pageerror',e=>issues.push(e.message))
  p.on('request',r=>issues.push(r.url()))
  p.setDefaultTimeout(8000)
  await p.clock.install()
  await p.setContent(page)
  await p.clock.pauseAt(new Date(await p.evaluate(()=>Date.now()+2000)))
  const el=s=>p.locator(s).first()
  const click=s=>el(s).evaluate(b=>b.click())
  const press=k=>p.keyboard.press(k)
  const score=()=>el('.final .result').innerText()
  const seek=()=>el('#goalSeek').inputValue()
  const run=ms=>p.clock.runFor(ms)
  const load=data=>p.evaluate(v=>receive(v),data)
  const make=()=>{
    const data=snapshot(20)
    const f=data.save.history.matches[0]
    f.us=1
    f.sides[0].score=1
    f.sides[1].score=2
    f.goals=[{minute:14,side:0,scorer:'<Player A>'},{minute:74,side:1},{minute:90,added:3,side:1,scorer:'Player C'}]
    return data
  }
  const noMotion=async()=>assert.equal(await p.locator('.goal-net,[style*="translateX"]').count(),0)

  await t.test('Play, pause, equalize and turn the game around, leaving final stats intact',async()=>{
    await load(make())
    await click('[data-metric="shots"] summary')
    await el('#gameList').evaluate(e=>{e.scrollTop=80})
    const scroll=await el('#gameList').evaluate(e=>e.scrollTop)
    const sheet=await el('#sheet').innerText()
    await el('#playGoals').focus()
    await press('Enter')
    assert.equal(await score(),'0 – 0')
    assert.equal(await el('.replay-final').innerText(),'최종 1 – 2')
    assert.equal(await p.evaluate(()=>document.activeElement.id),'goalSeek')
    assert.ok(await el('#scorers').isHidden())
    await run(550)
    assert.equal(await score(),'1 – 0')
    assert.equal(await el('.replay-who strong').innerText(),'<Player A>')
    const startPath=await el('.goal-net.c0 path').getAttribute('d')
    assert.equal(await el('.goal-net').evaluate(e=>getComputedStyle(e).color),red)
    await click('#goalPlay')
    await run(170)
    assert.notEqual(await el('.goal-net path').getAttribute('d'),startPath)
    await run(1600)
    assert.equal(await seek(),'1')
    await noMotion()
    await click('#goalPlay')
    await run(1350)
    assert.equal(await score(),'1 – 1')
    assert.match(await el('.final small').innerText(),/74′ · 동점골/)
    assert.equal(await el('.replay-who strong').innerText(),'선수 미확인')
    await run(1300)
    assert.equal(await score(),'1 – 2')
    assert.ok(await el('.goal-net.c1').isVisible())
    assert.equal(await el('.goal-net').evaluate(e=>getComputedStyle(e).color),blue)
    assert.match(await el('#goalSeek').getAttribute('aria-valuetext'),/90\+3′ · 역전골.*Player C/)
    assert.equal(await el('#goalPlay').getAttribute('aria-label'),'처음부터 재생')
    await run(2500)
    await noMotion()
    assert.equal(await seek(),'3')
    await click('#goalPlay')
    assert.equal(await score(),'0 – 0')
    assert.equal(await el('.game .result').innerText(),'1 – 2')
    assert.equal(await el('#sheet').innerText(),sheet)
    await press('Escape')
    assert.equal(await score(),'1 – 2')
    assert.ok(await el('#scorers').isVisible())
    assert.equal(await p.evaluate(()=>document.activeElement.id),'playGoals')
    assert.equal(await el('#gameList').evaluate(e=>e.scrollTop),scroll)
    assert.ok(await el('[data-metric="shots"]').evaluate(e=>e.open))
  })

  await t.test('Continuous scrubbing, reversed goals, fast input and motion preference changes',async()=>{
    await click('#playGoals')
    const box=await el('#goalSeek').boundingBox()
    await p.mouse.move(box.x+8,box.y+box.height/2)
    await p.mouse.down()
    await p.mouse.move(box.x+box.width-8,box.y+box.height/2,{steps:6})
    await p.mouse.up()
    assert.equal(await seek(),'3')
    await press('ArrowLeft')
    assert.equal(await score(),'1 – 1')
    assert.ok(await el('.goal-net.c1').isVisible())
    await press('Home')
    await press('ArrowRight')
    assert.equal(await p.locator('.goal-net').count(),1)
    assert.ok(await el('.goal-net.c0').isVisible())
    await run(2000)
    assert.equal(await seek(),'1')
    await click('#goalPlay')
    await run(1340)
    await p.emulateMedia({reducedMotion:'reduce'})
    // Chromium delivers the media change independently of the simulated clock.
    await p.waitForFunction(()=>document.getElementById('goalPlay').hidden)
    await run(100)
    await noMotion()
    assert.ok(await el('#goalPlay').isHidden())
    await run(2000)
    assert.equal(await seek(),'2')
    await press('End')
    assert.equal(await score(),'1 – 2')
    await noMotion()
    await click('#goalClose')
  })

  await t.test('Reduced motion, tied times, two-digit scores and stable narrow layouts',async()=>{
    const data=make(),f=data.save.history.matches[0]
    f.sides[0].score=10
    f.sides[1].score=0
    f.sides[0].name='긴 이름 테스트 축구 클럽'
    f.sides[1].name='아주 긴 이름의 선수단'
    f.goals=Array.from({length:10},(_,i)=>({side:0,minute:i>=8?90:12+6*i,added:i>=8?10:0,scorer:'Long name '.repeat(8)}))
    await load(data)
    for(const width of [320,480,760,1400]){
      await p.setViewportSize({width,height:width===1400?900:568})
      await click('#playGoals')
      await run(1000)
      assert.equal(await seek(),'0')
      assert.ok(await el('#goalPlay').isHidden())
      assert.equal(await el('#goalSeek').getAttribute('max'),'9')
      const layout=await p.evaluate(()=>{
        const height=document.querySelector('.board').offsetHeight
        for(let i=1;i<=9;i++){
          document.getElementById('goalNext').click()
          if(document.querySelector('.board').offsetHeight!==height)return 'height changed'
          for(const e of document.querySelectorAll('.board,.board-head,.scores,.final,.replay-controls,.replay-who,.replay-rail')){
            if(e.scrollWidth>e.clientWidth+1)return e.className
          }
        }
        return 'stable'
      })
      assert.equal(layout,'stable',String(width))
      assert.equal(await score(),'10 – 0')
      assert.match(await el('.final small').innerText(),/90\+10′ · 같은 시각 2골/)
      await noMotion()
      await click('#goalClose')
    }
    await p.emulateMedia({reducedMotion:'no-preference'})
  })

  await t.test('Changing match, data, page or visibility cancels the old playback',async()=>{
    const data=make()
    await load(data)
    await click('#playGoals')
    await run(500)
    await p.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'))})
    await noMotion()
    await p.evaluate(()=>{delete document.hidden;document.dispatchEvent(new Event('visibilitychange'))})
    await run(1700)
    assert.equal(await seek(),'1')
    await click('#goalPlay')
    await load(data)
    assert.equal(await score(),'1 – 2')
    assert.equal(await p.evaluate(()=>document.activeElement.id),'playGoals')
    await click('#playGoals')
    await run(500)
    await click('.game:nth-child(2)')
    await run(1600)
    assert.equal(await p.locator('#playGoals,.replay-controls').count(),0)
    assert.equal(await score(),'1 – 1')
    await click('.game')
    await click('#playGoals')
    await run(500)
    await click('[data-page=players]')
    await click('[data-page=match]')
    await run(1700)
    await noMotion()
    assert.equal(await score(),'1 – 2')
    const f=data.save.history.matches[0]
    f.sides[0].score=f.sides[1].score=0
    f.goals=[]
    await load(data)
    assert.equal(await p.locator('#playGoals,.replay-controls').count(),0)
    assert.equal(await score(),'0 – 0')
    assert.deepEqual(issues,[])
  })
})

test('Matchday editions, player collection, season map and broadcast',async t=>{
  const browser=await chromium.launch({executablePath:process.env.QA_BROWSER||undefined})
  t.after(()=>browser.close())
  const p=await browser.newPage({viewport:{width:1280,height:820},offline:true,reducedMotion:'no-preference'})
  p.setDefaultTimeout(10000)
  const issues=[]
  p.on('pageerror',e=>issues.push(e.message))
  p.on('request',r=>issues.push(r.url()))
  const data=snapshot(24)
  const games=data.save.history.matches
  for(const f of games)f.lineup=f.lineup.map(a=>({...a}))
  const f=games[0]
  f.sides[0].score=2
  f.goals=[{minute:12,side:1},{minute:66,side:0},{minute:90,added:3,side:0,scorer:'<Guest>'}]
  f.lineup[0].goals=2
  f.lineup[0].starting_role='ST'
  games[1].competition='Test <Cup>'
  games[2].competition='Test <Cup>'
  games[3].sides[1].score=4
  games[4].competition='Supercup'
  const $=s=>p.locator(s).first()
  const click=s=>$(s).evaluate(b=>b.click())
  const tab=n=>click('[data-edition='+n+']')
  const run=t=>p.clock.runFor(t)
  const load=v=>p.evaluate(d=>receive(d),v)
  const close=async()=>{
    await p.keyboard.press('Escape')
    await run(70)
    assert.ok(await $('#matchday').isHidden())
  }
  await p.clock.install()
  await p.setContent(page)
  await p.clock.pauseAt(new Date(await p.evaluate(()=>Date.now()+2500)))
  await load(data)
  await t.test('Opposite papers keep the same scoreboard and escape text',async()=>{
    await click('#playGoals')
    await click('#openMatchday')
    assert.equal(await p.locator('.replay-controls').count(),0)
    assert.ok(await $('#matchday').isVisible())
    assert.match(await $('.md-dateline').innerText(),/2024.11.02/)
    assert.match(await $('.md-sheet:not([inert]) h2').innerText(),/뒤집다/)
    assert.match(await $('.md-columns').innerText(),/<Guest>/)
    assert.equal(await p.locator('guest,cup').count(),0)
    await click('#mdFlip')
    assert.match(await $('.md-sheet:not([inert]) h2').innerText(),/놓친/)
    assert.deepEqual(await p.locator('.md-blockscore strong').allTextContents(),['2 – 1','2 – 1'])
    await close()
    assert.equal(await p.evaluate(()=>document.activeElement.id),'openMatchday')
  })

  await t.test('Tilt and turn a player card, including unused squad members',async()=>{
    await click('[data-page=players]')
    await click('button[data-select="uid-1"]')
    assert.equal(await $('.md-collect-name').textContent(),'가나다')
    assert.equal(await $('.md-tilt').getAttribute('data-finish'),'gold')
    assert.equal(await $('.md-card-stats b').textContent(),'2')
    await $('#mdCard').evaluate(b=>{
      const {left,top}=b.getBoundingClientRect()
      b.dispatchEvent(new PointerEvent('pointermove',{clientX:left+45,clientY:top+100}))
      b.click()
    })
    await run(30)
    assert.match(await $('.md-tilt').getAttribute('style'),/rotateY/)
    assert.equal(await $('#mdCard').getAttribute('aria-pressed'),'true')
    assert.match(await $('.md-verso').textContent(),/유효 슈팅/)
    assert.match(await $('#mdCard').getAttribute('aria-label'),/앞면 보기/)
    await click('#mdNext')
    assert.equal(await $('.md-collect-head b').textContent(),'미출전')
    assert.deepEqual(await p.locator('.md-card-stats b').allTextContents(),['—','—','—'])
    await tab('paper')
    await tab('cards')
    assert.equal(await $('.md-collect-name').textContent(),'Player B')
    await load(data)
    await close()
    assert.equal(await p.evaluate(()=>document.activeElement.dataset.select),'uid-1')
    await click('#profileName')
    assert.ok(await $('#mdCard').isVisible())
    await close()
    await click('[data-page=match]')
  })

  await t.test('Picking a stop updates other editions only and works in a narrow window',async()=>{
    const key=await $('.game[aria-pressed=true]').getAttribute('data-match')
    await click('#openMatchday')
    await p.setViewportSize({width:320,height:568})
    await tab('route')
    await run(100)
    assert.equal(await p.locator('.md-stop').count(),24)
    const inView=()=>$('.md-stop[aria-pressed=true]').evaluate(el=>{
      const p=el.parentElement.getBoundingClientRect(),q=el.getBoundingClientRect()
      return q.top>=p.top-1 && q.bottom<=p.bottom+1
    })
    assert.ok(await inView())
    await click('#mdBest')
    assert.match(await $('#mdTicket').innerText(),/연승/)
    await click('#mdLoss')
    assert.match(await $('#mdTicket').innerText(),/패배/)
    await $('.md-stop[aria-pressed=true]').focus()
    await p.keyboard.press('Home')
    assert.equal(await $('.md-stop[aria-pressed=true]').getAttribute('data-stop'),'0')
    assert.ok(await inView())
    await $('#mdLine').selectOption({label:'Supercup'})
    assert.ok(await $('#mdRide').isDisabled())
    await $('#mdLine').selectOption({label:'Test <Cup>'})
    const station=()=>$('.md-stop[aria-pressed=true]').getAttribute('data-stop')
    const start=await station()
    await click('#mdRide')
    assert.notEqual(await station(),start)
    await click('#mdRide')
    assert.equal(await station(),start)
    assert.ok(await inView())
    await click('#mdRead')
    assert.match(await $('.md-dateline').innerText(),/Test <Cup>/)
    await close()
    assert.equal(await $('.game[aria-pressed=true]').getAttribute('data-match'),key)
    await p.setViewportSize({width:1280,height:820})
  })

  await t.test('Ten-second clock, pause, chapter seek, replay and reduced motion',async()=>{
    await click('#openMatchday')
    await tab('news')
    const chapter=()=>$('.md-chapters [aria-pressed=true]').getAttribute('data-cut')
    assert.equal(await chapter(),'0')
    await run(2010)
    assert.equal(await chapter(),'1')
    assert.match(await $('.md-moment').innerText(),/90\+3′/)
    await click('#mdPlay')
    const stopped=await $('#mdSeek').inputValue()
    await run(1300)
    assert.equal(await $('#mdSeek').inputValue(),stopped)
    await click('#mdPlay')
    await run(3000)
    assert.equal(await chapter(),'2')
    await run(5200)
    assert.equal(await chapter(),'3')
    assert.equal(await $('#mdSeek').inputValue(),'10000')
    assert.equal(await $('#mdPlay').innerText(),'다시 보기')
    await click('#mdPlay')
    assert.equal(await chapter(),'0')
    await click('[data-cut="2"]')
    assert.equal(await $('#mdSeek').inputValue(),'4600')
    await $('#mdSeek').focus()
    await p.keyboard.press('Home')
    assert.equal(await chapter(),'0')
    await click('#mdPlay')
    await tab('route')
    await p.emulateMedia({reducedMotion:'reduce'})
    await click('#mdWatch')
    await run(2800)
    assert.equal(await $('#mdSeek').inputValue(),'0')
    await click('#mdPlay')
    await run(2300)
    assert.equal(await chapter(),'1')
    await tab('cards')
    await $('#mdCard').dispatchEvent('pointermove')
    assert.equal(await $('.md-tilt').getAttribute('style'),null)
    await close()
  })

  await t.test('Immediate reopen preserves the new view and reduced motion hides the tilt hint',async()=>{
    await p.evaluate(()=>{
      document.getElementById('openMatchday').click()
      document.getElementById('mdClose').click()
      document.getElementById('openMatchday').click()
      document.querySelector('[data-edition=cards]').click()
    })
    await run(90)
    assert.ok(await $('#mdCard').isVisible())
    assert.ok(await $('.md-motion-hint').isHidden())
    await $('#mdCard').focus()
    await p.keyboard.press('ArrowRight')
    assert.equal(await $('#mdPlayer').inputValue(),'1')
    await tab('route')
    await click('.md-stop')
    await tab('cards')
    assert.equal(await $('#mdPlayer').inputValue(),'0')
    await close()
  })

  await t.test('Long club names and a two-digit final score stay clear of broadcast captions',async()=>{
    const large=snapshot(1)
    const f=large.save.history.matches[0]
    Object.assign(f.sides[0],{name:'브라이턴 앤 호브 앨비언',score:11})
    Object.assign(f.sides[1],{name:'Borussia Mönchengladbach',score:10})
    Object.assign(f.lineup[0],{name:'Alexander Maximilian von Hohenstein',goals:3})
    f.goals=[]
    await load(large)
    await click('#openMatchday')
    await tab('news')
    await click('[data-cut="3"]')
    for(const [width,height] of [[320,568],[600,390],[1280,820]]){
      await p.setViewportSize({width,height})
      await run(40)
      const clear=await $('.md-ft').evaluate(el=>{
        const top=el.closest('.md-cut').querySelector('.md-banner').getBoundingClientRect().top
        return [...el.querySelectorAll('strong,b,.kit')].every(e=>e.getBoundingClientRect().bottom<=top)
      })
      assert.ok(clear,'Overlapping caption at '+width)
      assert.equal(await $('.md-ft strong').innerText(),'11 – 10')
    }
    await close()
    await load(data)
  })

  await t.test('Open issue survives refresh, missing matches only allow the player gallery',async()=>{
    await click('#openMatchday')
    const fresh=snapshot(0)
    await load(fresh)
    assert.equal(await $('.md-blockscore strong').innerText(),'2 – 1')
    await close()
    await click('[data-page=players]')
    await click('button[data-select="uid-1"]')
    assert.ok(await $('#mdCard').isVisible())
    assert.equal(await p.locator('[data-edition]:disabled').count(),3)
    assert.match(await $('.md-verso').textContent(),/저장 시점 CA/)
    await close()
    assert.deepEqual(issues,[])
  })
})

function rematchSnapshot(){
  const data=snapshot(16)
  const games=data.save.history.matches
  for(const f of games){
    f.sides[f.us].club_uid=101
    f.sides[1-f.us].club_uid=500+f.id
  }
  for(const idx of [0,15]){
    const f=games[idx],current=idx===0
    f.competition=current?'해오름컵':'가상 리그'
    Object.assign(f.sides[f.us],{name:'오름 시티',score:current?2:0,shots:current?16:10,on_target:current?7:3,passes:100,completed:current?84:80})
    Object.assign(f.sides[1-f.us],{name:'노을 FC',club_uid:202,score:current?1:2,shots:current?9:14})
    f.goals=[{minute:10,side:1-f.us},{minute:51,side:0}]
    if(current)f.goals.push({minute:86,side:0})
    const names=['유시온','권지후','민강재','현도원',current?'한태오':'박태민','장승윤','서이준',current?'정민재':'이정우','진서율','강하준',current?'문도윤':'강준우']
    const roles=['GK','DL','DC','DC','DR','MC',current?'AMC':'MC','MC','AML','AMR','ST']
    f.lineup=roles.map((role,i)=>({
      uid:10+i+(current && [4,7,10].includes(i)?100:0),name:names[i],started:true,played:true,
      starting_role:role,last_role:role,goals:current && [6,10].includes(i)?1:0,assists:0,
      shots:i===6?(current?4:1):0,on_target:current && i===6?2:0,passes:10,completed:9
    }))
    f.formations=[{},{}]
    f.formations[f.us]={opening:{name:current?'4-2-3-1':'4-3-2-1',roles:roles.slice(1)},changes:[]}
  }
  return data
}

async function rematchPage(t,data,options={}){
  const browser=await chromium.launch({executablePath:process.env.QA_BROWSER||undefined})
  t.after(()=>browser.close())
  const p=await browser.newPage({viewport:{width:1280,height:900},offline:true,locale:'ko-KR',...options})
  p.setDefaultTimeout(2800)
  const issues=[]
  p.on('pageerror',e=>issues.push(e.message))
  p.on('request',r=>issues.push(r.url()))
  t.after(()=>assert.deepEqual(issues,[]))
  await p.setContent(page)
  await p.evaluate(d=>receive(d),data)
  return p
}

test('Rematch compares across filters without moving the selected game or closing expanded metrics',async t=>{
  const p=await rematchPage(t,rematchSnapshot())
  await p.locator('#league').selectOption('해오름컵')
  await p.locator('#venue').selectOption('0')
  await p.locator('[data-metric=shots] summary').click()
  await p.locator('#playGoals').click()
  await p.locator('#openRematch').click()
  assert.equal(await p.locator('.replay-controls').count(),0)
  assert.equal(await p.locator('.game').count(),1)
  assert.match(await p.locator('#rematch').innerText(),/저장본 전체/)
  assert.match(await p.locator('[data-meeting="0"]').innerText(),/가상 리그/)
  assert.deepEqual(await p.locator('#rematch .result').allTextContents(),['2 – 0','2 – 1'])
  assert.deepEqual(await p.locator('.rm-stats tr:last-child td').allTextContents(),['80%','84%','+4%p'])
  await p.keyboard.press('Escape')
  assert.ok(await p.locator('[data-metric=shots]').evaluate(e=>e.open))
  assert.equal(await p.locator('#venue').inputValue(),'0')
  assert.equal(await p.evaluate(()=>document.activeElement.id),'openRematch')
})

test('Rematch keeps the player selected through fast switches and separates missing, substitute and unused records',async t=>{
  const data=rematchSnapshot(),[now,...rest]=data.save.history.matches
  now.lineup.push({...rest.at(-1).lineup[4],played:false,started:false})
  rest.at(-1).lineup.push({...now.lineup[7],played:true,started:false})
  const p=await rematchPage(t,data)
  const get=s=>p.locator(s)
  const field=id=>get('.rm-pitch [data-xi="'+id+'"]')
  const rows=()=>get('.rm-person tbody tr').allTextContents()
  await get('#openRematch').click()
  assert.equal(await get('.rm-pitch button:visible').count(),11)
  assert.match(await get('.rm-info').innerText(),/선발 변경 3명/)
  assert.match(await get('.rm-person').innerText(),/MC → AMC/)
  assert.ok((await rows()).includes('유효 슈팅02'))
  const kept=await field(16).elementHandle()
  await get('[data-meeting="0"]').press('Enter')
  assert.equal(await field(16).locator('b').innerText(),'MC')
  await field(14).click()
  assert.ok((await rows()).includes('출전선발미출전'))
  assert.ok((await rows()).includes('슈팅0—'))
  await get('.rm-changes [data-xi="117"]').click()
  assert.ok((await rows()).includes('출전교체선발'))
  await get('.rm-changes [data-xi="20"]').click()
  assert.ok((await rows()).includes('출전선발명단 미확인'))
  await field(16).click()
  await p.evaluate(()=>{
    const choices=document.querySelectorAll('[data-meeting]')
    for(let n=0;n<21;n++)choices[(n+1)%2].click()
  })
  assert.ok(await kept.evaluate(e=>e.isConnected && e.getAttribute('aria-pressed')==='true'))
  assert.equal(await field(16).locator('b').innerText(),'AMC')
  assert.equal(await get('.rm-pitch button:visible').count(),11)
  await get('#closeRematch').click()
  assert.ok(await get('#openRematch').isVisible())
})

test('Rematch freezes both fixtures until close, accepts the newest refresh and exits on navigation',async t=>{
  const data=rematchSnapshot(),fresh=rematchSnapshot()
  fresh.save.history.matches[0].sides[0].score=6
  fresh.save.history.matches.unshift({...fresh.save.history.matches[1],date:'2024-11-05',id:55})
  const p=await rematchPage(t,data)
  const get=s=>p.locator(s)
  const load=d=>p.evaluate(next=>receive(next),d)
  await get('#openRematch').click()
  await get('[data-meeting="0"]').click()
  await get('.rm-pitch [data-xi="10"]').click()
  await load(fresh)
  assert.match(await get('#rematch').innerText(),/새 저장본 도착/)
  assert.equal(await get('[data-meeting="1"] .result').textContent(),'2 – 1')
  assert.equal(await get('[data-meeting="0"]').getAttribute('aria-pressed'),'true')
  assert.equal(await p.evaluate(()=>document.activeElement.dataset.xi),'10')
  await get('#openMatchday').click()
  await p.keyboard.press('Escape')
  assert.ok(await get('#rematch').isVisible())
  await p.keyboard.press('Escape')
  assert.equal(await get('.final .result').innerText(),'6 – 1')
  assert.equal(await p.evaluate(()=>document.activeElement.id),'openRematch')
  await get('#openRematch').click()
  await get('[data-page="players"]').click()
  await get('[data-page="match"]').click()
  assert.equal(await get('#rematch').count(),0)
  await get('#openRematch').click()
  await get('[data-detail="duel"]').click()
  assert.equal(await get('#rematch').count(),0)
  await get('[data-detail="numbers"]').click()
  await load(data)
  await get('#openRematch').click()
  const replacement=snapshot(1)
  replacement.save.history.matches[0].id=700
  await load(replacement)
  await get('#playGoals').click()
  assert.equal(await get('.replay-controls').count(),0)
  assert.match(await get('#warning').innerText(),/새 저장본/)
  await load(data)
  await get('#openRematch').click()
  await load(snapshot(1))
  await load(snapshot(0))
  await get('#closeRematch').click()
  assert.equal(await get('.game').count(),0)
  assert.match(await get('#warning').innerText(),/새 저장본/)
  assert.ok(await get('.setup').isVisible())
  assert.equal(await p.evaluate(()=>document.activeElement.id),'checkSource')
})

test('Training management handles references, exceptions, notes, and isolated save previews',async t=>{
  const browser=await chromium.launch({executablePath:process.env.QA_BROWSER||undefined})
  t.after(()=>browser.close())
  const p=await browser.newPage({offline:true,viewport:{width:1120,height:800}})
  p.setDefaultTimeout(4000)
  const errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  p.on('request',r=>errors.push(r.url()))
  await p.setContent(page)
  const data=snapshot(1),names=['주1 가벼운','주1 빡센','주2 가벼운','주2 빡센','주1 가벼운']
  const weeks=names.map((name,i)=>({name,start:['2024-11-04','2024-11-11','2024-11-18','2024-11-25','2024-12-02'][i],
    sessions:[[101,i===4?11:202,11],[103,777,105],[11,i===2||i===3?14:11,11],[10,11,11],[302,11,105],[11,13,11],[10,11,11]]}))
  weeks[1].sessions[0]=[102,203,401]
  Object.assign(data.save,{club_id:1,source:'A.fm',imported_unix_ms:1000,
    management:{as_of:'2024-11-05',training:{weeks},club_matches_28d:1}})
  data.save.players[0].management={condition_pct:83,sharpness_pct:72,training:{focus_code:15,focus_hint:'슈팅'},medical:{recovery_hint:{stage_hint:'재활'}},
    training_satisfaction_hint:{score_raw:0,grade_hint:'무난',complaint_hint:null,reason_code_raw:71,reason_hint:'최근 훈련 세션에 만족',state_raw:3,modifier_raw:0},
    club_appearances:{played_7d:1,starts_7d:1,played_14d:1,starts_14d:1,played_28d:1,starts_28d:1}}
  data.save.players[1].management={training_satisfaction_hint:{score_raw:-20,previous_score_raw:-38,
    grade_hint:'무난',complaint_hint:'past',reason_code_raw:52,reason_hint:'훈련 수준 낮음',state_raw:3,modifier_raw:0}}
  await p.evaluate(d=>{
    window.chrome=window.chrome||{}
    window.savedTraining={}
    window.requests=[]
    window.chrome.webview={postMessage:r=>{
      if(r.training==='list')return setTimeout(()=>receive({training:{kind:'list',files:['A.fm','B.fm','C.fm'],saved:structuredClone(window.savedTraining)}}),0)
      if(r.training==='store'){
        window.savedTraining[r.scope]=structuredClone(r.prefs)
        return setTimeout(()=>receive({training:{kind:'stored',scope:r.scope}}),0)
      }
      window.requests.push(r)
    }}
    receive(d)
  },data)
  const el=s=>p.locator(s)
  const click=s=>el(s).click()
  await click('[data-page=training]')
  await el('#ref-0:enabled').waitFor()
  assert.equal(await el('.tr-slot').count(),42)
  assert.equal(await el('.tr-day[aria-current=date]').count(),1)
  assert.equal(await el('#trWeek option').count(),5)
  await el('#trNext').press('Enter')
  assert.equal(await el('#trWeek').inputValue(),'1')
  await click('#trToday')
  assert.match(await el('.tr-week').last().innerText(),/팀 결속력\*[\s\S]*기본 일정으로 추정/)
  await click('#trCodes summary')
  await el('[data-code="401"]').fill('직접 확인')
  await el('[data-code="777"]').fill('훈련 & 확인')
  await click('#trLabels')
  await el('#trLabels:enabled').waitFor()
  assert.match(await el('.tr-week').first().innerText(),/훈련 & 확인/)
  assert.match(await el('.tr-week').last().innerText(),/직접 확인/)
  await click('#ref-0')
  await el('#ref-0:enabled').waitFor()
  await el('#trWeek').selectOption('4')
  assert.match(await el('.tr-alert').innerText(),/다이렉트 공격 누락/)
  await click('#accept-4')
  await el('#accept-4:enabled').waitFor()
  assert.equal(await el('.tr-alert').count(),0)
  assert.match(await el('.tr-compare').innerText(),/허용한 조정/)
  await click('#tr-players')
  await el('#trOrder').selectOption('satisfaction')
  assert.match(await el('#trTotal').innerText(),/3명 · 만족도 판독 2명/)
  await el('#trQuery').fill('no such player')
  assert.ok(await el('#trEmpty').isVisible())
  await click('[data-tr=reset]')
  assert.equal(await el('#trQuery').inputValue(),'')
  assert.ok(await el('#trQuery').evaluate(input=>input===document.activeElement))
  assert.equal(await el('#trPlayers tr').count(),3)
  assert.match(await el('#trPlayers tr').first().innerText(),/Player B.*-38 → -20 · 무난.*과거 불만.*52 · 훈련 수준 낮음/)
  assert.match(await el('#trPlayers tr').nth(1).innerText(),/가나다.*0 · 무난.*부상·재활 중.*71 · 최근 훈련 세션에 만족/)
  assert.match(await el('#trPlayers tr').last().innerText(),/Player C.*—/)
  await el('#trGroup').selectOption('rehab')
  assert.equal(await el('#trPlayers tr').count(),1)
  const rehabRow=(await el('#trPlayers tr').innerText()).replace(/\s+/g,' ')
  assert.match(rehabRow,/가나다.*83%.*72%.*1 \/ 1.*슈팅.*재활/)
  await click('#tr-notes')
  assert.equal(await el('.tr-reason').count(),1)
  assert.deepEqual(await el('.tr-totals b').allTextContents(),['현재 불만 0명','과거 불만 1명'])
  assert.doesNotMatch(await el('.tr-reasons').innerText(),/최근 훈련 세션에 만족/)
  assert.match(await el('.tr-reason').innerText(),/Player B[\s\S]*훈련 수준 낮음/)
  const mixed=structuredClone(data)
  const cases=[
    ['Current',-34,'불만',52,'current',1],
    ['History',-33,'무난',52,'past',1],
    ['Request',-24,'무난',31,'past_request',1],
    ['Injury',0,'무난',52,'uncertain',1],
    ['Unknown',26,null,52,'uncertain',1],
    ['Youth',-38,'불만',52,'current',2],
    ['Satisfied',54,'매우 만족',71,null,1],
  ]
  mixed.save.players=cases.map(([name,score_raw,grade_hint,reason_code_raw,complaint_hint,team_id],i)=>({
    uid:10+i,name,team_id,management:{
      training_satisfaction_hint:{score_raw,grade_hint,reason_code_raw,complaint_hint,state_raw:0,modifier_raw:0,
        reason_hint:({31:'수비 전술 훈련 추가 요청',52:'훈련 수준 낮음',71:'최근 훈련 세션에 만족'})[reason_code_raw]},
      medical:{recovery_hint:name==='Injury'?{stage_hint:'치료'}:null}
    }
  }))
  await p.evaluate(d=>receive(d),mixed)
  assert.deepEqual(await el('.tr-totals b').allTextContents(),['현재 불만 1명','과거 불만 1명','과거 요청 1명','시점 미확인 2명'])
  assert.deepEqual(await el('.tr-reason > b').allTextContents(),['Current','History','Request','Injury','Unknown'])
  assert.deepEqual(await el('.tr-reason .tr-timing').allTextContents(),['현재 불만','과거 불만','과거 요청','시점 미확인','시점 미확인'])
  assert.match(await el('.tr-reason').nth(2).innerText(),/수비 전술 훈련 추가 요청.*단일 사례/)
  assert.match(await el('.tr-reason').nth(3).innerText(),/부상·재활 중/)
  assert.match(await el('.tr-reason').nth(4).innerText(),/등급 미확인/)
  await p.setViewportSize({width:320,height:610})
  assert.equal(await el('.tr-reasons').evaluate(e=>e.scrollWidth<=e.clientWidth+1),true)
  await p.setViewportSize({width:1120,height:800})
  await click('#tr-players')
  await el('#trGroup').selectOption('all')
  assert.match(await el('#trTotal').innerText(),/현재 불만 2명 · 과거 불만 1명/)
  assert.equal(await el('#trPlayers [data-timing=current]').count(),2)
  assert.match(await el('#trPlayers').innerText(),/54 · 매우 만족/)
  await el('#trQuery').fill('History')
  assert.match(await el('#trTotal').innerText(),/현재 불만 0명 · 과거 불만 1명/)
  await el('#trQuery').fill('')
  await click('#tr-notes')
  await p.evaluate(d=>receive(d),data)
  assert.deepEqual(await el('.tr-totals b').allTextContents(),['현재 불만 0명','과거 불만 1명'])
  assert.equal(await el('.tr-note').count(),0)
  await el('#trNote').fill('<b>훈련 수준</b>')
  await click('#trAdd')
  await el('.tr-note').waitFor()
  assert.match(await el('.tr-note').innerText(),/<b>훈련 수준<\/b>/)
  assert.equal(await el('#trNote').inputValue(),'')
  const frame={state:'collecting',expires_unix_ms:Date.now()+60000,last_success_unix_ms:Date.now(),
    sources:{save_file:'A.fm',save_imported_unix_ms:1000,save_status:'저장 기준'},
    lines:[{x:42,y:90,text:'선수가 훈련 수준에 대해서 불만을 표시했습니다.'},
      {x:42,y:140,text:'가나다, Player B 모두 현재 훈련에 불만족스럽다고 합니다. 대부분 현재 받고 있는 훈련 수준이 낮아서 불만이다.'}]}
  await el('#trNote').fill('작성 중')
  await p.evaluate(f=>receive({...f,expires_unix_ms:2}),frame)
  await p.evaluate(f=>receive({...f,sources:{...f.sources,save_file:'C.fm'}}),frame)
  assert.equal(await el('#trStoreMail').count(),0)
  await p.evaluate(f=>receive(f),frame)
  assert.match(await el('#trMail').innerText(),/다수의 사유 · 훈련 수준이 낮음/)
  assert.equal(await el('.tr-note').count(),1)
  await click('#trStoreMail')
  assert.match(await el('#trMessage').innerText(),/메일 날짜/)
  await el('#trMailDate').fill('2024-11-04')
  await p.evaluate(f=>receive(f),frame)
  await click('#trStoreMail')
  await el('#trStoreMail:enabled').waitFor()
  assert.equal(await el('#trNote').inputValue(),'작성 중')
  assert.equal(await el('.tr-note').count(),3)
  assert.match(await el('.tr-note').first().innerText(),/개인 사유 미확인/)
  await click('#trStoreMail')
  assert.match(await el('#trMessage').innerText(),/이미 기록/)
  await click('#tr-calendar')
  for(const [width,height] of [[320,610],[760,540],[1410,890]]){
    await p.setViewportSize({width,height})
    assert.ok(await el('main').evaluate(e=>e.scrollWidth<=e.clientWidth+1))
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
  }
  await el('#trSource').selectOption('B.fm')
  assert.equal(await el('.tr-week').count(),0)
  await el('#trSource').selectOption('C.fm')
  await p.evaluate(d=>receive({training:{kind:'preview',id:window.requests[0].id,save:{...d.save,source:'B.fm'}}}),data)
  assert.equal(await el('.tr-week').count(),0)
  await p.evaluate(d=>receive({training:{kind:'preview',id:window.requests[1].id,save:{...d.save,source:'C.fm',
    management:{as_of:'2024-11-05',training_error:'구단 불일치'}}}}),data)
  assert.match(await el('main').innerText(),/구단 불일치/)
  await click('#trRefresh')
  await p.evaluate(()=>receive({training:{kind:'preview',id:window.requests[2].id,error:'저장 중'}}))
  assert.match(await el('#trStatus').innerText(),/갱신 보류.*C.fm.*마지막 성공/)
  assert.match(await el('main').innerText(),/저장 중/)
  await click('#tr-players')
  assert.match(await el('#trPlayers').innerText(),/83%/)
  await click('#tr-notes')
  assert.equal(await el('.tr-note').count(),0)
  assert.equal(await el('#trMailDate').count(),0)
  await el('#trSource').selectOption('')
  assert.equal(await el('.tr-note').count(),3)
  await p.evaluate(d=>receive({...d,save:{...d.save,imported_unix_ms:2000}}),data)
  assert.equal(await el('#trMailDate').count(),0)
  await click('#tr-calendar')
  await p.evaluate(d=>receive({...d,static:true}),data)
  assert.ok(await el('[data-page=training]').isHidden())
  assert.equal(await el('.tr-week').count(),0)
  assert.deepEqual(errors,[])
})

test('Rematch downgrades to accessible lists for unverified roles and partial records',async t=>{
  const data=rematchSnapshot()
  const games=data.save.history.matches,latest=games[0],prior=games.at(-1)
  delete prior.formations
  prior.lineup[0].name=latest.lineup[0].name='<Name> & Example'
  const p=await rematchPage(t,data,{hasTouch:true}),get=s=>p.locator(s)
  await get('#openRematch').tap()
  assert.match(await get('#rematch').innerText(),/위치 미확인/)
  assert.equal(await get('.rm-pitch').count(),0)
  assert.equal(await get('.rm-list button').count(),11)
  assert.ok((await get('.rm-list button').first().boundingBox()).height>=44)
  await get('.rm-list button').first().tap()
  assert.equal(await get('.rm-person h3').textContent(),'<Name> & Example')
  assert.equal(await get('name').count(),0)
  await get('#closeRematch').click()
  prior.lineup.pop()
  latest.sides[0].on_target=null
  await p.evaluate(d=>receive(d),data)
  await get('#openRematch').click()
  await get('[data-meeting="0"]').click()
  assert.equal(await get('.rm-list button').count(),10)
  assert.doesNotMatch(await get('#rematch').innerText(),/선발 변경 [0-9]/)
  assert.deepEqual(await get('.rm-stats tr').nth(2).locator('td').allTextContents(),['3','—','—'])
  await get('#closeRematch').click()
  prior.lineup=latest.lineup=[]
  await p.evaluate(d=>receive(d),data)
  await get('#openRematch').click()
  assert.match(await get('#rematch').innerText(),/선수 기록이 없습니다/)
  await get('#closeRematch').click()
  delete latest.sides[0].club_uid
  await p.evaluate(d=>receive(d),data)
  assert.equal(await get('#openRematch').count(),0)
  assert.match(await get('#sheet').innerText(),/구단 ID 미확인/)
})

test('Rematch keeps the pitch balanced, names accessible and pressure stats consistent across sizes',async t=>{
  const data=rematchSnapshot()
  const longName='Román de la Peña <Example> & A Very Long Surname'
  for(const index of [0,15])data.save.history.matches[index].lineup[5].name=longName
  const p=await rematchPage(t,data),get=s=>p.locator(s)
  const faces=Object.fromEntries(data.save.history.matches[0].lineup.map(a=>[a.uid,{name:a.name,cutout:photo}]))
  await p.evaluate(faces=>receive({face_revision:1,faces}),faces)
  await p.emulateMedia({reducedMotion:'reduce'})
  await get('#openRematch').click()
  assert.equal(await get('.rm-pitch button:visible img').count(),11)
  const layout=()=>get('.rm-pitch').evaluate(field=>{
    const bounds=field.getBoundingClientRect()
    const visible=[...field.querySelectorAll('button:not([hidden])')]
    const occupied=visible.map(n=>n.getBoundingClientRect())
    const centers=visible.filter(b=>b.querySelector('b').textContent==='MC').map(b=>{
      const r=b.getBoundingClientRect()
      return (r.left+r.width/2-bounds.left)/bounds.width
    })
    const overlapping=occupied.some((a,i)=>occupied.slice(0,i).some(b=>
      Math.min(a.right,b.right)-Math.max(a.left,b.left)>1&&Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>1))
    return {overlapping,centers}
  })
  const {centers}=await layout()
  assert.ok(Math.abs(centers[0]+centers[1]-1)<.02)
  assert.equal(await get('.rm-stats tr').nth(3).locator('td').last().evaluate(e=>getComputedStyle(e).color),
    await get('.gain').first().evaluate(e=>getComputedStyle(e).color))
  for(const [width,height] of [[320,568],[760,540],[1400,900]]){
    await p.setViewportSize({width,height})
    assert.ok(!(await layout()).overlapping)
    assert.ok(await get('#rematch').evaluate(e=>e.scrollWidth<=e.clientWidth+1))
    await get('.rm-pitch [data-xi="15"]').press('Enter')
    assert.equal(await get('.rm-person h3').textContent(),longName)
    await get('[data-meeting="0"]').click()
    assert.ok(!(await layout()).overlapping)
    assert.equal(await get('.rm-pitch').evaluate(e=>e.getAnimations({subtree:true}).length),0)
    await get('[data-meeting="1"]').click()
  }
  await get('#playGoals').click()
  assert.equal(await get('#rematch').count(),0)
  await get('#openRematch').click()
  await get('#limit').selectOption('5')
  assert.equal(await get('#rematch').count(),0)
})

test('Rematch honors the visible pin action when a save arrives and skips removed fixtures',async t=>{
  const data=rematchSnapshot(),fresh=rematchSnapshot()
  fresh.save.history.matches.unshift({...fresh.save.history.matches[1],date:'2024-11-05',id:55})
  const p=await rematchPage(t,data)
  const get=s=>p.locator(s)
  const load=d=>p.evaluate(next=>receive(next),d)
  const key=()=>get('.game[aria-pressed="true"]').getAttribute('data-match')
  const original=await key()
  await get('#openRematch').click()
  await load(fresh)
  await get('#latest').click()
  assert.equal(await key(),original)
  assert.equal(await get('#latest').getAttribute('aria-pressed'),'false')
  await get('#latest').click()
  assert.notEqual(await key(),original)
  await load(data)
  await get('#openRematch').click()
  await load(snapshot(1))
  await get('.game').nth(1).click()
  assert.equal(await key(),original)
  assert.match(await get('#warning').innerText(),/새 저장본/)
  await load(data)
  await get('#openRematch').click()
  await load(snapshot(0))
  await get('#latest').click()
  assert.equal(await get('#rematch,.game').count(),0)
  assert.ok(await get('.setup').isVisible())
  assert.equal(await p.evaluate(()=>document.activeElement.id),'checkSource')
  assert.match(await get('#warning').innerText(),/새 저장본/)
})

test('Season filters, previews and match round trips isolate the automatic table',async t=>{
 const browser=await chromium.launch({executablePath:process.env.QA_BROWSER||undefined})
 t.after(()=>browser.close())
 const p=await browser.newPage({viewport:{width:1000,height:700},offline:true})
 p.setDefaultTimeout(4500)
 const errors=[]
 p.on('pageerror',e=>errors.push(e.message))
 await p.setContent(page)
 await p.evaluate(()=>{
  window.sent=[]
  window.chrome??={}
  window.chrome.webview={postMessage:v=>window.sent.push(v)}
 })
 const load=data=>p.evaluate(v=>receive(v),data)
 const el=s=>p.locator(s)
 const click=s=>el(s).first().click()
 const request=()=>p.evaluate(()=>window.sent.at(-1))
 const file=(name,n)=>{
  const v=snapshot(n)
  v.save.source=name
  for(const [i,f] of v.save.history.matches.entries()){
   f.competition=i===0?'Cup':'Premier League'
   f.tactics=[i%2?'Blue mk2 Basic':'Blue mk2.1 Wide']
   f.sides[f.us].detail={clear_cut_chances:2}
   f.goals=f.sides.flatMap((s,side)=>Array.from({length:s.score},()=>({side,minute:35,scorer:'A'})))
   if(i===2||i===4){
    f.recorded_preset={name:f.tactics[0],team_bits:[3,6],mentality_code:6,setting_14_code:2}
    f.preset_matches_opening=true
    f.formations=[{changes:[],preset_candidates:[{tick:10800,tactic:'Press',minute:46}],
      team_orders:[{tick:2400,team_bits:[3,6],mentality_code:7,setting_14_code:2,named:false}],
      clock:{half_tick:10800,restart_tick:10858,end_tick:21658,half_time_subs:7}},{}]
    f.goals.forEach((g,j)=>g.event_tick=8300+j)
    f.chance_events=[{side:0,tick:5800},{side:0,tick:18000}]
    f.sides[0].detail.shots_by_period=[10,0,0,0]
    f.sides[1].detail={shots_by_period:[10,0,0,0],clear_cut_chances:0}
    f.shot_events=f.sides.flatMap((s,side)=>Array.from({length:s.shots},(_,j)=>
      ({side,tick:240*(j+1)+side,minute_zero_based:j+1,second:0})))
    if(i===4){
     f.formations[0]={changes:[],missing_period_records:true,no_orders:{same_slots:true,interval_sub_tick:11300}}
     f.sides[1].detail.shots_by_period=[9,1,0,0]
     f.shot_events[19]={side:1,tick:11380,minute_zero_based:45,second:0}
    }
   }
  }
  return v
 }
 await load(file('new.fm',20))
 await click('[data-page=season]')
 await load({season:{id:(await request()).id,files:['old.fm','bad.fm']}})
 assert.match(await el('.sn-heading h2').innerText(),/19경기/)
 assert.equal(await el('#sn-goals').inputValue(),'190')
 await el('#sn-year').selectOption('all')
 assert.match(await el('.sn-heading h2').innerText(),/전체 대회 20경기/)
 await el('#sn-league').selectOption('Premier League')
 assert.equal(await el('#sn-goals').count(),0)
 await el('#sn-year').selectOption('2024')
 await el('#sn-goals').fill('100')
 await click('#sn-apply')
 const goal=await request()
 assert.deepEqual(goal.target,[100,38])
 await load({season:{id:goal.id,stored:true}})
 await el('#sn-venue').selectOption('1')
 assert.equal(await el('#sn-goals').count(),0)
 await el('#sn-venue').selectOption('')
 assert.equal(await el('#sn-goals').inputValue(),'100')
 await click('#sn-methodTab')
 assert.deepEqual(await el('.sn-compare [data-group-row] td:nth-child(2)').allTextContents(),['1','1','17'])
 await el('#sn-method').selectOption('instant')
 assert.equal(await el('#sn-goals').count(),0)
 assert.match(await el('.sn-heading h2').innerText(),/1경기 · 즉석 결과 추정/)
 await click('#sn-intervalTab')
 assert.equal(await el('#sn-basis').inputValue(),'missing')
 assert.equal(await el('#sn-scope').count(),0)
 await el('#sn-method').selectOption('direct')
 assert.equal(await el('#sn-basis').inputValue(),'')
 await click('#sn-expand0')
 assert.match(await el('#sn-record0').innerText(),/10:00 · 전술명 없는 설정 기록 · 팀 지침 동일 · 성향 공격형 → 극단적 공격형/)
 await click('#sn-expand0')
 await el('#sn-method').selectOption('')
 assert.equal(await el('#sn-goals').inputValue(),'100')
 await el('#sn-basis').selectOption('regular')
 assert.deepEqual(await el('.sn-compare [data-group-row] td:first-child small').allTextContents(),['직접 진행 추정','즉석 결과 추정'])
 await click('#sn-g1')
 assert.equal(await el('#sn-review [data-season=match]').count(),1)
 await click('#sn-expand0')
 assert.equal(await el('#sn-record0 .sn-used').count(),2)
 await click('#sn-expand0')
 await el('#sn-basis').selectOption('')
 await el('#sn-league').selectOption('Cup')
 assert.equal(await el('#sn-goals').inputValue(),'')
 await el('#sn-league').selectOption('Premier League')
 await el('#sn-tactic').selectOption('v:mk2.1')
 assert.match(await el('.sn-heading h2').innerText(),/9경기/)
 await click('#sn-intervalTab')
 assert.match(await el('.sn-compare').innerText(),/1 \/ 9경기 집계/)
 assert.match(await el('.sn-compare').innerText(),/20\.00 · 20\.00/)
 assert.match(await el('.sn-compare').innerText(),/전술 전환 기록 없음 1경기/)
 await el('#sn-basis').selectOption('missing')
 assert.match(await el('.sn-compare').innerText(),/1 \/ 1경기 집계/)
 assert.equal(await el('#sn-scope').count(),0)
 assert.equal(await el('#sn-review [data-season=match]').count(),1)
 await click('#sn-expand0')
 assert.match(await el('#sn-record0 .sn-interval').innerText(),/중간 전환 여부.*45:00.*90:00/s)
 await click('#sn-expand0')
 await el('#sn-basis').selectOption('')
 await click('#sn-totals')
 assert.match(await el('.sn-compare').innerText(),/10 · 10/)
 await click('#sn-g1')
 assert.equal(await el('#sn-review [data-season=match]').count(),1)
 await click('#sn-expand0')
 assert.match(await el('#sn-record0 .sn-used').innerText(),/하프타임.*Press/s)
 assert.match(await el('#sn-record0 .sn-interval').innerText(),/하프타임 7명 교체/)
 await click('#sn-all')
 await el('#sn-situation').selectOption('nil')
 assert.equal(await el('.sn-compare [data-group-row]').count(),1)
 assert.equal(await el('#sn-review [data-season=match]').count(),1)
 await click('#sn-expand0')
 assert.match(await el('#sn-record0 .sn-interval').innerText(),/시작 점수.*0–0/s)
 await el('#sn-scope').selectOption('switched')
 assert.equal(await el('.sn-compare [data-group-row]').count(),0)
 assert.equal(await el('#sn-review [data-season=match]').count(),0)
 assert.match(await el('.sn-compare').innerText(),/조건에 맞는 구간 없음 · 1경기/)
 await el('#sn-situation').selectOption('')
 assert.equal(await el('.sn-compare [data-group-row]').count(),1)
 await click('#sn-expand0')
 assert.match(await el('#sn-record0 .sn-interval').innerText(),/Press/)
 await el('#sn-scope').selectOption('opening')
 await click('#sn-expand0')
 assert.doesNotMatch(await el('#sn-record0 .sn-interval').innerText(),/Press/)
 await el('#sn-scope').selectOption('')
 assert.equal(await el('.sn-compare [data-group-row]').count(),2)
 await click('#sn-shapeTab')
 await click('#sn-attackTab')
 assert.match(await el('.sn-compare').innerText(),/전환율/)
 await click('#sn-roleTab')
 assert.match(await el('.sn-compare').innerText(),/배정 미확인/)
 await click('#sn-playerTab')
 await el('#sn-player').selectOption('1')
 await el('#sn-second').selectOption('2')
 assert.match(await el('.sn-compare').innerText(),/둘 다 미출전/)
 await el('#sn-file').selectOption('bad.fm')
 const old=await request()
 await el('#sn-file').selectOption('old.fm')
 const chosen=await request()
 await load({season:{...file('bad.fm',4),id:old.id}})
 assert.equal(await el('.sn-summary').count(),0)
 await load({season:{...file('old.fm',30),id:chosen.id}})
 await click('#sn-g0')
 await click('#sn-blank')
 await el('#sn-sort').selectOption('many')
 await click('#sn-expand9')
 assert.ok(await el('#sn-record9').isVisible())
 await click('#sn-m9')
 assert.match(await el('#source').innerText(),/old.fm/)
 await load(file('fresh.fm',5))
 assert.equal(await el('.game').count(),29)
 await click('#backSeason')
 assert.equal(await el('#sn-blank').getAttribute('aria-pressed'),'true')
 assert.equal(await el('#sn-sort').inputValue(),'many')
 assert.equal(await p.evaluate(()=>document.activeElement.id),'sn-m9')
 assert.ok(await el('#sn-record9').isVisible())
 assert.ok(await p.evaluate(()=>$('page').scrollTop>0))
 assert.equal(await el('#sn-file').inputValue(),'old.fm')
 await click('#sn-m1')
 await p.keyboard.press('Escape')
 await el('#sn-file').selectOption('')
 assert.match(await el('.sn-heading h2').innerText(),/4경기/)
 await el('#sn-file').selectOption('bad.fm')
 await load({season:{id:(await request()).id,error:'읽을 수 없습니다.'}})
 assert.equal(await el('.sn-summary').count(),0)
 assert.equal(await el('.sn-warn').innerText(),'읽을 수 없습니다.')
 await el('#sn-file').selectOption('')
 const incomplete=file('past.fm',6)
 incomplete.save.year=2025
 incomplete.save.day_code=240
 await load(incomplete)
 assert.match(await el('.sn-warn').innerText(),/보류/)
 assert.equal(await el('.sn-race').count(),0)
 await el('#sn-year').selectOption('all')
 await click('#sn-intervalTab')
 await el('#sn-basis').selectOption('regular')
 for(const width of [760,390]){
  await p.setViewportSize({width,height:540})
  assert.equal(await p.evaluate(()=>document.body.scrollWidth<=innerWidth && $('page').scrollWidth<=$('page').clientWidth),true)
 }
 await click('[data-page=match]')
 assert.equal(await el('.game').count(),6)
 assert.deepEqual(errors,[])
})

test('SNS preferences, published votes, legend replies and quotes stay scoped to the save',async t=>{
 const browser=await chromium.launch({executablePath:process.env.QA_BROWSER||undefined})
 t.after(()=>browser.close())
 const p=await browser.newPage({viewport:{width:1280,height:880},offline:true})
 const errors=[]
 p.on('pageerror',e=>errors.push(e.message))
 p.setDefaultTimeout(4500)
 await p.setContent(page)
 const data=snapshot(2)
 data.save.imported_unix_ms=500
 const fans=[['paperplane','종이 전술판','fan'],['rotationlab','두 팀 만들기','fan'],['blue_terry','존 테리','legend'],['blue_drogba','디디에 드로그바','legend'],['teamdesk','윤해준 기자','press']].map(([handle,name,role])=>({name,handle,role,voice:'경기를 분석하고 지난 글과 연결합니다.'}))
 const settings={accounts:{},active:100,people:12,rivals:15,arguments:45,depth:3,recall:30,legends:2,spicy:30,fan_heat:2,legend_heat:1,press_heat:0,catchup:0,catchup_ai:true,second:false}
 const feed={fans,settings,version:9,ready:false,threads:[{event:{date:'2117-08-14',key:'x',club:'첼시',logo:630,game:{home:true,opponent:'레스터',competition:'프리미어 리그',scored:4,conceded:2},players:[]},edition:{names:{blue_terry:'존 테리'}},local:{caption:'레스터전 네 골로 승리합니다.',posts:[
  {author:'rotationlab',text:'오늘은 명단 뜨자마자 오른쪽부터 봤습니다. 드디어 셀러스!',quote:{author:'paperplane',id:42,event:'prior',date:'2117-08-11',name:'종이 전술판',text:'다음 경기 오른쪽은 워멀드 그대로.'}},
  {author:'paperplane',parent:0,text:'오늘은 자리까지 확인했습니다 ㅋㅋ'},
  {author:'blue_drogba',text:'오늘 마무리가 좋았어요.'},
  {author:'blue_terry',parent:2,text:'두 골이나 내준 건요?'}
 ]}}],analytics:{polls:{x:{question:'DCR 자리, 누가 선발로 나올까요?',labels:['Spencer Wormald','Ryan Sellears','다른 선수'],counts:[25,25,7],result:{official:true,pick:1,summary:'예상 선발 7/11 · 자리까지 7/11 · DCR 선발 Ryan Sellears'}}},records:{2117:[1,7,1,7]}},
 activity:{trends:[{name:'Ryan Sellears',writers:8,posts:13}],friends:{rotationlab:[['paperplane',3]]},latest:{},seasons:[]}}
 feed.threads.push({event:{key:'prior',date:'2117-08-11',club:'첼시',logo:630,players:[],sessions:[]},
  local:{caption:'레스터전 준비 일정입니다.',posts:[{author:'paperplane',text:'다음 경기 오른쪽은 워멀드 그대로.'}]}})
 await p.evaluate(({data,feed})=>{
  window.chrome??={};window.requests=[];window.chrome.webview={postMessage:v=>window.requests.push(v)}
  receive(data);navigate('social');receive({social:{...feed,id:1}})
 },{data,feed})
 const el=s=>p.locator(s)
 assert.match(await el('.so-hit').innerText(),/적중.*공동 1위/)
 assert.match(await el('.so-stream .so-embed').innerText(),/워멀드/)
 assert.match(await el('.so-rail').innerText(),/8명 · 13개/)
 if(process.env.SNS_SCREENSHOTS)await p.screenshot({path:'qa/x-timeline.png'})
 await el('.so-stream [data-so-origin]').click()
 assert.equal(await el('#so-event').inputValue(),'prior')
 assert.match(await el('.so-stream').innerText(),/레스터전 준비 일정/)
 await el('[data-so-tab=legend]').click()
 assert.equal(await el('.so-stream .so-legend').count(),2)
 await el('[data-so-settings]').click()
 if(process.env.SNS_SCREENSHOTS)await p.screenshot({path:'qa/x-settings.png'})
 await el('[data-sp-tab=people]').click()
 await el('[data-sp-role]').selectOption('legend')
 await el('[data-person=name]').fill('주장 <T>')
 await el('[data-person=often]').check()
 await p.evaluate(feed=>{receive({social:{updated:500}});receive({social:{...feed,id:2}})},feed)
 assert.equal(await el('[data-person=name]').inputValue(),'주장 <T>')
 await p.setViewportSize({width:390,height:760})
 if(process.env.SNS_SCREENSHOTS)await p.screenshot({path:'qa/x-person.png'})
 for(const tab of ['people','general','feed','tone']){
   await el('[data-sp-tab='+tab+']').click()
   assert.ok(await el('.sp-body').evaluate(n=>n.scrollWidth<=n.clientWidth+1))
 }
 await el('[data-pref=legend_heat]').selectOption('3')
 await el('.sp-save').click()
 const job=await p.evaluate(()=>window.requests.filter(v=>v.social).at(-1))
 assert.equal(job.social,'preferences')
 assert.equal(job.branch,9)
 assert.equal(job.settings.legend_heat,3)
 assert.equal(job.settings.accounts.blue_terry.name,'주장 <T>')
 assert.equal(job.settings.accounts.blue_terry.often,true)
 fans[2].name='주장 <T>'
 await p.evaluate(v=>receive(v),{social:{id:job.id,saved:true,settings:job.settings,fans}})
 assert.equal(await el('.sp-dialog').count(),0)
 assert.match(await el('.so-stream .so-post').last().innerText(),/존 테리/)
 assert.equal(await el('.so-stream t').count(),0)
 assert.deepEqual(errors,[])
})
test('Community links match, stands, originals and player opinion across read-only refreshes',async t=>{
 const browser=await chromium.launch({executablePath:process.env.QA_BROWSER||undefined})
 t.after(()=>browser.close())
 const p=await browser.newPage({viewport:{width:1280,height:900},offline:true})
 const errors=[]
 p.on('pageerror',e=>errors.push(e.message))
 p.setDefaultTimeout(5000)
 await p.setContent(page)
 const data=snapshot(2),g=data.save.history.matches[0]
 Object.assign(data.save,{imported_unix_ms:333,source:'test.fm',club_id:1})
 g.sides[0].score=4;g.id=30;g.sides[1].name='노팅엄';g.sides[0].name='첼시'
 const key=g.date+'-m-30-2-4-1'
 const topic={uid:1,name:'푸스코',title:'푸스코, 전반에 벌써 교체?',fact:'13′·22′ 득점 → 28′ 교체 아웃 → 33′ 노팅엄 득점',before:'09.18 아스날전 · 20′ 득점 → 38′ 교체'}
 const fans=[['paperplane','종이 전술판'],['rotationlab','두 팀 만들기'],['deckchair','접이식 의자']].map(([handle,name])=>({name,handle,role:'fan',voice:'경기를 보고 얘기합니다.'}))
 const posts=['푸스코는 해트트릭 하려면 몇 분 안에 해야 됨?','다음 경기를 생각하면 일찍 빼는 쪽에 한 표요.','그래도 한 골 더 넣을 수 있었을 텐데.'].map((text,i)=>({author:fans[i].handle,text,parent:i===1?0:null}))
 const q={author:'paperplane',name:'종이 전술판',id:2,event:key,date:g.date,text:posts[0].text}
 const old={...q,event:'prior',id:1,date:'2024-02-11',text:'다음에는 푸스코가 선발일 거야.'}
 const community={revision:333,events:{[key]:{fixture:30,topic:topic.title,fact:topic.fact}},players:{1:{name:'가나다',support:['paperplane',3,q],games:[1,2,3].map(()=>({date:g.date,summary:'노팅엄전',subject:'기용',counts:[3,1,2],quote:q}))}},disputes:{paperplane:{rotationlab:4}},awards:{2023:[{title:'가장 뜻밖의 적중',quote:old}]}}
 const card={fixture:30,official:true,topics:[topic,{title:'압달라, 이번엔 벤치',fact:'직전 공식전 2골 2도움 → 선발 제외 · 74′ 투입'}],
   visitors:[{handle:'stand_team2_1',name:'노팅엄 목도리',text:'결국 빼 준 건 저쪽 벤치네.'},{handle:'stand_team2_2',name:'노팅엄 동네 펍',text:'우리가 한 골 넣었을 때는 정말 좋았는데.',parent:0}],
   opinions:[1,-1,0].map((stance,index)=>({stance,index,up:48,turnout:74})),popular:true,primary:0,meme:'compare'}
 const feed={version:5,fans,community,ready:false,budget:{limit:5000,used:280,rate:1700},threads:[{event:{key,date:g.date,club:'첼시',game:{home:false,opponent:'노팅엄',competition:'프리미어 리그',scored:4,conceded:1},players:[]},edition:{community:card},local:{caption:'노팅엄 원정에서 승리했습니다.',posts}}]}
 await p.evaluate(({data,community})=>{
   window.chrome??={};window.sent=[];window.chrome.webview={postMessage:v=>window.sent.push(v)}
   receive(data);receive({community:{...community,revision:300}})
 },{data,community})
 const el=s=>p.locator(s)
 const reply=async social=>p.evaluate(v=>receive(v),{social})
 assert.equal(await el('#cm-match button').count(),0)
 await p.evaluate(community=>receive({community}),community)
 await el('#cm-match button').click()
 await reply({...feed,id:1})
 assert.match(await el('.cm-feature').innerText(),/인기글 · 추천 48/)
 assert.equal(await el('.so-stream').getByText(posts[0].text,{exact:true}).count(),1)
 await el('[data-cm-all]').click()
 assert.equal(await el('.cm-feature .so-post').count(),3)
 await el('[data-cm-return]').click()
 assert.ok(await el('#cm-match button').isVisible())
 await el('[data-page=social]').click()
 await reply({...feed,id:2})
 await el('[data-so-back]').first().click()
 assert.ok(await el('#cm-meme').evaluate(c=>c.getContext('2d').getImageData(1,1,1,1).data[3]===255))
 if(process.env.SNS_SCREENSHOTS)await p.screenshot({path:'qa/community-screen.png'})
 await el('[data-cm-seat=away]').click()
 assert.match(await el('.cm-feature').innerText(),/노팅엄 목도리/)
 assert.equal(await el('.cm-feature .cm-guest').count(),2)
 assert.equal(await el('.so-stream').getByText(posts[0].text,{exact:true}).count(),0)
 await p.setViewportSize({width:390,height:820})
 if(process.env.SNS_SCREENSHOTS)await p.screenshot({path:'qa/community-mobile.png'})
 assert.ok(await el('.so-wrap').evaluate(n=>n.scrollWidth<=n.clientWidth+1))
 await el('[data-cm-seat=home]').click()
 await el('.cm-awards summary').click()
 await el('.cm-awards [data-so-origin]').click()
 const requests=()=>p.evaluate(()=>window.sent.filter(s=>s.social))
 assert.deepEqual((await requests()).at(-1),{social:'original',revision:333,id:3,event:'prior',branch:5,line:1})
 await reply({id:3,version:5,original:{event:{key:'prior',date:old.date,club:'첼시',sessions:[],players:[]},local:{caption:'훈련',posts:[old]}}})
 assert.match(await el('.so-stream').innerText(),/푸스코가 선발/)
 await p.setViewportSize({width:1280,height:900})
 await el('[data-page=players]').click()
 await el('[data-profile]').filter({hasText:'가나다'}).click()
 assert.equal(await el('.cm-player .cm-bar').count(),3)
 await el('.cm-player .cm-link').first().click()
 await reply({...feed,id:4})
 await el('[data-cm-return]').click()
 assert.match(await el('.cm-player').innerText(),/가장 자주 지지/)
 assert.deepEqual((await requests()).map(v=>v.social),['feed','feed','original','feed'])
 assert.deepEqual(errors,[])
})
