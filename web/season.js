'use strict'

// One snapshot only. Never use the current squad to infer historic appearances.
const SeasonAnalysis = (() => {
 const own = f => f.sides[f.us]
 const other = f => f.sides[1-f.us]
 const unknown = '미확인'
 const playLabels={direct:'직접 진행 추정',instant:'즉석 결과 추정',unknown:'진행 방식 미확인'}
 function playMode(f){
  const t=f.formations?.[f.us]
  // Older snapshots predate the hint. A missing clock alone proves nothing.
  const direct=t?.play_mode_hint==='direct'||!!t?.clock
  const instant=t?.play_mode_hint==='instant'||!!t?.no_orders
  if(direct===instant)return 'unknown'
  if(direct)return 'direct'
  return t.team_orders?.length||t.changes?.length||t.preset_candidates?.length?'unknown':'instant'
 }
 const yearOf = (date,start=7) => Number(date.slice(0,4)) - (Number(date.slice(5,7))<start?1:0)
 const yearLabel = (year,start) => start===1?String(year):year+'/'+String(year+1).slice(-2)
 const preset = f => f.preset_matches_opening===false ? unknown :
   f.recorded_preset?.name || f.tactics?.[0] || unknown
 const version = f => preset(f).match(/mk\s*\d+(?:\.\d+)*/i)?.[0].replace(/\s/g,'').toLowerCase() || ''
 const shape = f => f.formations?.[1-f.us]?.opening?.name || unknown
 const band = f => own(f).score<3?'0~2골':own(f).score<5?'3~4골':'5골 이상'
 const validUid = id => Number.isInteger(id) && id>0 && id<0xffffffff
 const percent = (n,d) => n==null||!d?null:n*100/d
 function sum(rows,get){
  if(!rows.length)return null
  let total=0
  for(const row of rows){
   const value=get(row)
   if(!Number.isFinite(value))return null
   total+=value
  }
  return total
 }

 function summarize(rows){
  const n=rows.length
  const goals=sum(rows,f=>own(f).score),against=sum(rows,f=>other(f).score)
  const shots=sum(rows,f=>own(f).shots),target=sum(rows,f=>own(f).on_target)
  const chances=sum(rows,f=>own(f).detail?.clear_cut_chances)
  const win=rows.filter(f=>own(f).score>other(f).score).length
  const draw=rows.filter(f=>own(f).score===other(f).score).length
  const mean=v=>v==null?null:v/n
  return {n,win,draw,loss:n-win-draw,winRate:percent(win,n),goals,against,shots,target,chances,
   conversion:percent(goals,shots),accuracy:percent(target,shots),
   gf:mean(goals),ga:mean(against),spg:mean(shots),cpg:mean(chances)}
 }

 // A season target belongs to one full competition. Subsets never change its denominator.
 function pace(stats,goal,scheduled,partial=false){
  const {n,goals,gf}=stats
  if(!Number.isInteger(goal)||goal<1||!Number.isInteger(scheduled)||scheduled<1||n>scheduled)return null
  const rate=goal/scheduled,left=scheduled-n
  return {rate,left,gap:n?goals-rate*n:null,progress:percent(goals,goal),
   expected:partial||!n?null:gf*scheduled,
   required:partial||!left||!n?null:Math.max(0,goal-goals)/left}
 }
 function group(rows,category,order=[]){
  const buckets=new Map(order.map(k=>[k,[]]))
  for(const row of rows){
   const key=category(row)
   if(!buckets.has(key))buckets.set(key,[])
   buckets.get(key).push(row)
  }
  const result=[...buckets].map(([key,list])=>({key,list,stats:summarize(list)}))
  return order.length?result:result.sort((a,b)=>b.list.length-a.list.length)
 }
 function participation(f,uid){
  const list=f.lineup||[]
  const hits=list.filter(p=>p.uid===uid)
  if(!validUid(uid)||hits.length>1)return unknown
  const p=hits[0]
  if(p){
   if(p.started && p.played)return '선발'
   if(p.started===false && p.played===true)return '교체 출전'
   if(p.started===false && p.played===false)return '미출전'
   return unknown
  }
  return list.filter(a=>a.started).length===11 && list.every(a=>validUid(a.uid)) &&
   new Set(list.map(a=>a.uid)).size===list.length?'미출전':unknown
 }
 function pair(f,a,b){
  const x=participation(f,a),y=participation(f,b)
  if([x,y].includes(unknown))return unknown
  if(x==='미출전')return y==='미출전'?'둘 다 미출전':'두 번째만 출전'
  return y==='미출전'?'첫 번째만 출전':'둘 다 출전'
 }
 // Compare the *recorded opening* role only when the entire shape was verified.
 function starters(f){
  const slots=f.recorded_preset?.positions
  if(f.preset_matches_opening!==true||!Array.isArray(slots)||slots.length!==11)return []
  const players=f.lineup.filter(p=>p.started)
  if(players.length!==11||new Set(players.map(p=>p.starting_slot)).size!==11||
   new Set(slots.map(p=>p.position)).size!==11||!slots.every(s=>s.position&&players.some(p=>p.starting_slot===s.position)))return []
  return players.map(p=>({...p,role:slots.find(s=>s.position===p.starting_slot).role_hint}))
 }
 function byRole(list,role){
  const names=new Map()
  const groups=group(list,f=>{
   const players=starters(f).filter(p=>p.role===role)
   if(!players.length||!players.every(p=>validUid(p.uid)))return '배정 미확인'
   players.sort((a,b)=>a.uid-b.uid)
   const key=players.map(p=>p.uid).join('/')
   names.set(key,players.map(p=>p.name).join(' + '))
   return key
  })
  return groups.map(g=>({...g,label:names.get(g.key)||g.key}))
 }
 function attack(f,baseline){
  const {shots,score}=own(f)
  const rate=percent(score,shots)
  if(shots==null||baseline.spg==null)return unknown
  if(shots===0)return '슈팅 없음'
  if(rate==null||baseline.conversion==null)return unknown
  if(shots<baseline.spg)return rate<baseline.conversion?'슈팅·전환율 모두 낮음':'슈팅만 적음'
  return rate<baseline.conversion?'전환율만 낮음':'두 지표 평균 이상'
 }
 // FM records orders at 4 Hz. Preserve this ordering through stoppage time:
 // a displayed 45+2 can precede a 46th-minute order at the interval.
 const ticksPerMinute=240
 const metrics=['gf','ga','shots','allowed','chances','conceded']
 const emptyCounts=()=>Object.fromEntries(metrics.map(k=>[k,0]))
 const unavailable=reason=>({rows:[],reason})
 const cuts={dismissal:'퇴장',unreplaced:'교체 없는 이탈',unnamed:'전술명 없는 배치 변경',instructions:'전술명 없는 팀 지침 변경',unverified:'이전 팀 지침 미확인'}
 // A team order can change mentality without changing the 96 instruction
 // bits. Identical bits can belong to different named presets.
 function adjustments(f){
  const t=f.formations?.[f.us]
  if(!t?.team_orders?.length)return []
  const named=[...(t.changes||[]),...(t.preset_candidates||[])].filter(c=>c.tactic)
  let prev=f.preset_matches_opening===true?f.recorded_preset:null,last=0
  const result=[]
  for(const order of t.team_orders){
   if(!order.named){
    if(named.some(c=>c.tick>last&&c.tick<order.tick))prev=null
    const known=Array.isArray(prev?.team_bits)&&Array.isArray(order.team_bits)
    const changed=known?prev.team_bits.join()!==order.team_bits.join():null
    result.push({tick:order.tick,changed,from:prev?.mentality_code,to:order.mentality_code,
     setting:prev!=null&&prev.setting_14_code!==order.setting_14_code})
   }
   prev=order
   last=order.tick
  }
  return result
 }
 const goalTick=g=>g.event_tick??g.path?.tick
 const totals=(f,events,get)=>Array.isArray(events)&&f.sides.every((s,i)=>get(s)===events.filter(e=>e.side===i).length)
 // One shot gives a four-tick range for the restart. Intersect every
 // second-half range, using team period counts, never the displayed minute
 // alone. A paired interval substitution in a compact record is 80 ticks
 // before restart. It may disambiguate a range, never override a conflict.
 function regularWindows(f,t){
  const shots=f.shot_events
  if(!totals(f,shots,s=>s.shots)||!f.sides.every(s=>{
   const n=s.detail?.shots_by_period
   return n?.length===4&&n.every(x=>Number.isInteger(x)&&x>=0)&&n.reduce((a,b)=>a+b,0)===s.shots
  }))return null
  const sorted=shots.slice().sort((a,b)=>a.tick-b.tick)
  let start=0,lo=10858,hi=15658
  for(let period=0;period<4;period++){
   const counts=f.sides.map(s=>s.detail.shots_by_period[period])
   const stop=start+counts[0]+counts[1]
   for(const shot of sorted.slice(start,stop)){
    if(![0,1].includes(shot.side)||--counts[shot.side]<0||!Number.isInteger(shot.tick)||
     shot.tick<0||shot.tick>40000||!Number.isInteger(shot.minute_zero_based)||!Number.isInteger(shot.second)||
     shot.second<0||shot.second>=60)return null
    const sec=shot.minute_zero_based*60+shot.second
    if(!period&&Math.floor(shot.tick/4)!==sec)return null
    if(period===1){
     if(sec<2700||sec>=6600)return null
     const upper=shot.tick-4*sec+10800
     lo=Math.max(lo,upper-3)
     hi=Math.min(hi,upper)
    }
   }
   start=stop
  }
  if(lo>hi)return null
  const paired=t.no_orders?.interval_sub_tick
  const restart=t.clock?.restart_tick??(lo===hi?lo:Number.isInteger(paired)?paired+80:null)
  if(!Number.isInteger(restart)||restart<lo||restart>hi||(!t.clock&&!t.no_orders))return null
  const first=f.sides.reduce((n,s)=>n+s.detail.shots_by_period[0],0)
  const second=f.sides.reduce((n,s)=>n+s.detail.shots_by_period[1],0)
  if((!t.clock&&!second)||sorted.slice(0,first).some(s=>s.tick>=restart-58)||
   sorted.slice(first+second).some(s=>s.tick<restart+10800))return null
  return [{start:0,stop:10800},{start:restart,stop:restart+10800}]
 }
 function segments(f,situation='',scope='',basis=''){
  const t=f.formations?.[f.us],clock=t?.clock
  const opening=f.recorded_preset?.name
  if(basis){
   if(basis==='missing'&&playMode(f)!=='instant')return unavailable('즉석 결과 추정 경기 아님')
   if(playMode(f)==='unknown')return unavailable('진행 방식 미확인')
   if(!t||f.preset_matches_opening!==true||!opening?.trim())return unavailable('선발 전술 미확인')
   const windows=regularWindows(f,t)
   if(!windows)return unavailable('정규시간 대조 불가')
   const restart=windows[1].start
   const stamp=tick=>{
    const sec=Math.floor((tick>=restart?tick-restart+10800:tick)/4)
    return String(Math.floor(sec/60)).padStart(2,'0')+':'+String(sec%60).padStart(2,'0')
   }
   const valid=(e,tick)=>[0,1].includes(e.side)&&Number.isInteger(tick)&&tick>=0&&tick<=40000&&
    (clock?tick<clock.end_tick:true)&&(tick<restart-58||tick>=restart)
   const report=tally(f,windows.map(w=>({...w,tactic:opening})),situation,'',valid,x=>x,stamp)
   return {...report,regular:true,sameSlots:t.no_orders?.same_slots}
  }
  if(playMode(f)==='instant')return unavailable('전술 전환 기록 없음')
  if(clock&&playMode(f)!=='direct')return unavailable('진행 방식 미확인')
  if(!clock)return unavailable(t?.missing_period_records?'전후반 종료 기록 미확인':'구간 시각·배치 미확인')
  const {half_tick:half,restart_tick:restart,end_tick:end}=clock
  if(![half,restart,end].every(Number.isInteger)||half<10800||half>15600||
   restart-half!==58||end-restart<10800||end-restart>15600)return unavailable('경기 시계 불일치')
  if(f.preset_matches_opening!==true||!opening?.trim())return unavailable('선발 전술 미확인')
  const elapsed=tick=>tick-Math.min(restart-half,Math.max(0,tick-half))
  const seconds=tick=>Math.floor((tick<half?tick:10800+Math.max(0,tick-restart))/4)
  const stamp=tick=>{
   if(tick>=half&&tick<=restart)return '하프타임'
   const sec=seconds(tick),min=Math.floor(sec/60),limit=tick<half?45:90
   return (min>limit?limit+'+'+(min-limit):String(min).padStart(2,'0'))+':'+String(sec%60).padStart(2,'0')
  }
  const changes=t.changes||[]
  let cut=t.cut
  if(cut&&(!Number.isInteger(cut.tick)||cut.tick<=0||cut.tick>=end||!Object.hasOwn(cuts,cut.reason)))
   return unavailable('부분 판독 경계 미확인')
  if(changes.length&&!t.reconciled&&(!cut||cut.reason==='unnamed'))return unavailable('배치 변경 미확인')
  const edits=adjustments(f)
  if(edits.some(c=>!Number.isInteger(c.tick)||c.tick<=0||c.tick>=end))return unavailable('팀 지침 시각 미확인')
  const first=edits.find(c=>c.changed!==false)
  if(first&&(!cut||first.tick<cut.tick))cut={tick:first.tick,reason:first.changed?'instructions':'unverified'}
  const orders=[...changes,...(t.preset_candidates||[])].sort((a,b)=>a.tick-b.tick)
  const starts=[{tick:0,tactic:opening}]
  for(const [i,c] of orders.entries()){
   if(cut&&c.tick>=cut.tick)break
   if(!Number.isInteger(c.tick)||c.tick<=0||c.tick>=end||!c.tactic?.trim()||
    (i&&orders[i-1].tick===c.tick&&orders[i-1].tactic!==c.tactic))return unavailable('전술 변경 미확인')
   if(c.tactic!==starts.at(-1).tactic)starts.push(c)
  }
  // Keep a common sample for all metrics. Never distribute missing events
  // in proportion to playing time or count missing events as zeros.
  const valid=(event,tick)=>(event.side===0||event.side===1)&&Number.isInteger(tick)&&
    tick>=0&&tick<end&&(tick<half||tick>=restart)
  const periods=[[0,0,0,0],[0,0,0,0]]
  if(!totals(f,f.shot_events,s=>s.shots))return unavailable('슈팅 미확인')
  for(const s of f.shot_events){
   if(!valid(s,s.tick)||!Number.isInteger(s.minute_zero_based)||
    !Number.isInteger(s.second)||s.second<0||s.second>=60||
    seconds(s.tick)!==60*s.minute_zero_based+s.second)return unavailable('슈팅 시계 불일치')
   periods[s.side][Number(s.tick>=restart)]++
  }
  if(!f.sides.every((s,i)=>periods[i].every((n,j)=>s.detail?.shots_by_period?.[j]===n)))
   return unavailable('전후반 슈팅 불일치')
  const transitions=starts.slice(1).map(c=>({...c,at:stamp(c.tick)}))
  if(cut)starts.push({tick:cut.tick,tactic:null})
  const windows=starts.map((c,i)=>({start:c.tick,stop:starts[i+1]?.tick??end,tactic:c.tactic}))
  const report=tally(f,windows,situation,scope,valid,elapsed,stamp)
  if(report.reason)return report
  return {...report,orders:transitions,adjustments:edits.map(c=>({...c,at:stamp(c.tick)})),halfTimeSubs:clock.half_time_subs,
   cut:cut?{at:stamp(cut.tick),reason:cuts[cut.reason],ticks:elapsed(end)-elapsed(cut.tick)}:null}
 }
 function tally(f,windows,situation,scope,valid,elapsed,stamp){
  if(!totals(f,f.goals,s=>s.score)||!f.goals.every(g=>valid(g,goalTick(g))))return unavailable('득점 시각 미확인')
  const goals=f.goals.slice().sort((a,b)=>goalTick(a)-goalTick(b))
  let gf=0,ga=0,cursor=0
  const matchesScore=()=>!situation||(situation==='nil'&&gf+ga===0)||
   (situation==='level'&&gf===ga)||(situation==='behind'&&gf<ga)||(situation==='lead'&&gf>ga)
  const rows=[]
  const advance=g=>{if(g.side===f.us)gf++;else ga++}
  for(const [i,c] of windows.entries()){
   // Excluded first-half added time still affects the score at the restart.
   while(cursor<goals.length&&goalTick(goals[cursor])<c.start)advance(goals[cursor++])
   const matchesScope=!scope||scope===(i===0?'opening':'switched')
   let start=c.start,score=gf+'–'+ga,include=matchesScore()
   const stop=c.stop
   if(elapsed(start)===elapsed(stop))return unavailable('전술 변경 미확인')
   const append=until=>{
    const ticks=elapsed(until)-elapsed(start)
    if(ticks)rows.push({key:c.tactic,start,stop:until,from:stamp(start),to:stamp(until),
     ticks,score,include:include&&matchesScope,...emptyCounts()})
   }
   while(cursor<goals.length&&goalTick(goals[cursor])<stop){
    const g=goals[cursor++]
    advance(g)
    // The finishing shot and goal belong to the state before the goal.
    // Split only on entering/leaving the requested state.
    if(include!==matchesScore()){
     const next=goalTick(g)+1
     append(next)
     start=next
     score=gf+'–'+ga
     include=!include
    }
   }
   append(stop)
  }
  const add=(e,tick,ours,theirs)=>{
   if(!valid(e,tick))return false
   const row=rows.find(r=>r.start<=tick&&tick<r.stop)
   if(row)row[e.side===f.us?ours:theirs]++
   return true
  }
  for(const g of goals)add(g,goalTick(g),'gf','ga')
  if(!totals(f,f.chance_events,s=>s.detail?.clear_cut_chances)||
   !f.chance_events.every(e=>add(e,e.tick,'chances','conceded')))return unavailable('결정적 기회 미확인')
  if(!f.shot_events.every(s=>add(s,s.tick,'shots','allowed')))return unavailable('슈팅 시각 미확인')
  return {rows:rows.filter(r=>r.include&&r.key!==null),unassigned:rows.filter(r=>r.key===null)}
 }
 function byTactic(list,situation='',scope='',basis=''){
  const buckets=new Map(),excluded=new Map()
  let matches=0,partial=0,unassigned=0
  for(const f of list){
   const {rows,reason,cut}=segments(f,situation,scope,basis)
   if(reason){
    excluded.set(reason,(excluded.get(reason)||0)+1)
    continue
   }
   if(!rows.length)continue
   matches++
   if(cut){partial++;unassigned+=cut.ticks}
   const seen=new Set(),method=playMode(f)
   for(const r of rows){
    const key=basis?JSON.stringify([method,r.key]):r.key
    if(!buckets.has(key))buckets.set(key,{key,method,tactic:r.key,list:[],count:0,ticks:0,total:emptyCounts()})
    const group=buckets.get(key)
    if(!seen.has(key))group.list.push(f)
    seen.add(key)
    group.count++
    group.ticks+=r.ticks
    for(const k of metrics)group.total[k]+=r[k]
   }
  }
  const groups=[...buckets.values()].sort((a,b)=>b.ticks-a.ticks)
  for(const g of groups){
   g.minutes=g.ticks/ticksPerMinute
   g.per90=Object.fromEntries(metrics.map(k=>[k,g.total[k]*90/g.minutes]))
  }
  return {groups,matches,partial,unassigned,excluded}
 }
 function first30(f){
  const goals=f.goals||[]
  const valid=goals.every(g=>Number.isInteger(g.minute)&&g.minute>=0&&(g.side===0||g.side===1)) &&
   f.sides.every((s,i)=>s.score===goals.filter(g=>g.side===i).length)
  const count=side=>valid?goals.filter(g=>g.side===side && g.minute<=30).length:null
  const shots=f.shot_events
  const checked=Array.isArray(shots) && shots.every(s=>Number.isInteger(s.minute_zero_based)&&s.minute_zero_based>=0&&(s.side===0||s.side===1)) &&
   f.sides.every((s,i)=>s.shots===shots.filter(x=>x.side===i).length)
  const early=checked?shots.filter(s=>s.minute_zero_based<30):null
  const ours=early?.filter(s=>s.side===f.us)
  const forwards=(f.lineup||[]).filter(p=>p.started && ['ST','AMC'].includes(p.starting_role))
  const verified=starters(f)
  const attackers=ours && ours.every(s=>validUid(s.uid))?forwards.map(p=>({
   role:verified.find(v=>v.uid===p.uid)?.role||p.starting_role,name:p.name,shots:ours.filter(s=>s.uid===p.uid).length
  })):[]
  const timeline=f.formations?.[f.us]
  const events=segments(f).orders??(timeline?.reconciled?timeline.changes.filter(c=>Number.isInteger(c.minute)):[])
  return {gf:count(f.us),ga:count(1-f.us),shots:ours?.length??null,allowed:early?early.length-ours.length:null,
   attackers,before:events.filter(c=>c.minute<=30),next:events.find(c=>c.minute>30)}
 }
 function filtered(rows,{venue='',tactic='',method=''}){
  return rows.filter(f=>(!method||playMode(f)===method) && (venue===''||f.us===Number(venue)) &&
    (!tactic || tactic==='v:'+version(f) || tactic==='t:'+preset(f)))
 }
 function review(rows,{blank=false,sort='date'}={}){
  const list=rows.map(f=>({f,early:first30(f)})).filter(r=>!blank||r.early.gf===0)
  const value=({f,early})=>({few:early.shots,many:early.shots==null?null:-early.shots,
   low:percent(own(f).score,own(f).shots),goals:own(f).score})[sort]??Infinity
  return list.sort((a,b)=>value(a)-value(b)||b.f.date.localeCompare(a.f.date))
 }
 return {yearOf,yearLabel,preset,version,shape,band,group,summarize,pace,participation,pair,starters,byRole,attack,segments,byTactic,first30,filtered,review,playMode,playLabels}
})()
if(typeof module!=='undefined')module.exports=SeasonAnalysis
