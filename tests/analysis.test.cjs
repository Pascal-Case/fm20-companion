'use strict'
const {test} = require('node:test')
const assert = require('node:assert/strict')
const A = require('../web/analysis.js')

function fixture(id,us=0,competition='League') {
  const home = {id:1,score:1,shots:8,on_target:3,passes:10,completed:9}
  const away = {id:2,score:2,shots:4,on_target:2,passes:2,completed:1}
  return {id,us,date:`2024-02-${String(id).padStart(2,'0')}`,competition,lineup:[],
          sides:us ? [away,home] : [home,away]}
}
const sequence = n => Array.from({length:n},(_,i) => fixture(n-i,i%2))
const metric = (view,id) => A.compare(view,A.metrics.find(m=>m.id===id))
const ids = rows => rows.map(r=>r.id)

const S=require('../web/season.js')

function timedFixture(){
  const f=fixture(1,1)
  f.preset_matches_opening=true
  f.recorded_preset={name:'Basic'}
  f.formations=[{},{
    clock:{half_tick:11280,restart_tick:11338,end_tick:22138},
    changes:[{tactic:'Basic',tick:14938,minute:61,shape:{name:'3-4-1-2'}}],reconciled:true,
    preset_candidates:[{tactic:'Wide',tick:2400,minute:11},{tactic:'Wide',tick:2500,minute:11},
      {tactic:'Press',tick:11280,minute:46}]
  }]
  f.sides[0].detail={shots_by_period:[1,0,0,0],clear_cut_chances:0}
  f.sides[1].detail={shots_by_period:[2,1,0,0],clear_cut_chances:2}
  f.sides[0].shots=1
  f.sides[1].shots=3
  f.shot_events=[
    {side:1,tick:2399,minute_zero_based:9,second:59},
    {side:1,tick:2400,minute_zero_based:10,second:0},
    {side:0,tick:11279,minute_zero_based:46,second:59},
    {side:1,tick:11338,minute_zero_based:45,second:0}
  ]
  f.goals=[{side:0,minute:10,event_tick:2398},{side:1,minute:11,event_tick:2400},
    {side:0,minute:46,event_tick:11344,kind:1}]
  f.chance_events=[{side:1,tick:2400},{side:1,tick:15111}]
  return f
}
test('Away team, exact boundaries, first-half stoppage and half-time switch use raw ticks',()=>{
  const f=timedFixture()
  const {rows}=S.segments(f)
  assert.deepEqual(rows.map(r=>[r.key,r.from,r.ticks/240,r.gf,r.ga,r.shots,r.allowed,r.chances]),[
    ['Basic','00:00',10,0,1,1,0,0],
    ['Wide','10:00',37,1,0,1,1,1],
    ['Press','하프타임',15,0,1,1,0,0],
    ['Basic','60:00',30,0,0,0,0,1]
  ])
  assert.deepEqual(S.first30(f).before.map(c=>c.tactic),['Wide'])
  assert.equal(S.first30(f).next.tactic,'Press')
  assert.equal(S.first30(f).next.at,'하프타임')
})

test('Score filters count the scoring play in its prior state and conserve playing time',()=>{
  const f=timedFixture()
  f.goals.reverse()
  const get=state=>S.segments(f,state).rows
  assert.deepEqual(get('').map(r=>r.score),['0–0','0–1','1–1','1–2'])
  assert.deepEqual(get('nil').map(r=>[r.key,r.ticks,r.ga]),[['Basic',2399,1]])
  const level=get('level'),trailing=get('behind'),leading=get('lead')
  assert.equal(leading.length,0)
  assert.deepEqual(trailing.map(r=>[r.key,r.shots,r.chances,r.gf]),[
    ['Basic',1,0,0],['Wide',1,1,1],['Press',0,0,0],['Basic',0,1,0]
  ])
  for(const key of ['ticks','gf','ga','shots','allowed','chances','conceded']){
    const sum=rows=>rows.reduce((n,r)=>n+r[key],0)
    assert.equal(sum(get('')),sum(level)+sum(leading)+sum(trailing),key)
  }
  const empty=S.byTactic([f],'lead')
  assert.equal(empty.matches,0)
  assert.equal(empty.excluded.size,0)
  assert.equal(empty.groups.length,0)
})

test('Opening and switched spells partition time even when the same tactic returns at a different score',()=>{
  const f=timedFixture()
  const get=(scope,situation='')=>S.segments(f,situation,scope).rows
  assert.deepEqual(get('opening').map(r=>r.key),['Basic'])
  assert.deepEqual(get('switched').map(r=>r.key),['Wide','Press','Basic'])
  assert.deepEqual(get('opening','behind').map(r=>r.ticks),[1])
  assert.deepEqual(get('switched','behind').map(r=>r.key),['Wide','Press','Basic'])
  const basic=S.byTactic([f],'','switched').groups.find(g=>g.key==='Basic')
  assert.equal(basic.minutes,30)
  assert.equal(basic.per90.chances,3)
  assert.equal(basic.total.shots,0)
  f.formations[1].changes=[]
  f.formations[1].preset_candidates=[{tactic:'Basic',tick:2400}]
  const noSwitch=S.byTactic([f],'','switched')
  assert.equal(noSwitch.matches,0)
  assert.equal(noSwitch.excluded.size,0)
  assert.deepEqual(get('opening','level'),get('','level'))
})

test('Lead changes within one tactic do not create spurious tactical switches',()=>{
  const f=timedFixture()
  f.formations[1].changes=[]
  f.formations[1].preset_candidates=[]
  f.goals=[{side:1,event_tick:2400},{side:0,event_tick:11279},{side:0,event_tick:11338}]
  const all=S.segments(f)
  assert.equal(all.rows.length,1)
  assert.deepEqual(all.orders,[])
  const level=S.segments(f,'level')
  assert.deepEqual(level.rows.map(r=>[r.score,r.ticks,r.gf,r.ga]),[['0–0',2401,1,0],['1–1',1,0,1]])
  const lead=S.byTactic([f],'lead').groups[0]
  assert.equal(lead.ticks,11279-2400)
  assert.equal(lead.total.allowed,1)
  assert.equal(lead.total.gf,0)
  assert.equal(lead.total.ga,1)
  assert.equal(lead.total.chances,0)
  f.shot_events.pop()
  assert.equal(S.byTactic([f],'nil').groups.length,0)
  delete f.formations[1].clock
  f.formations[1].missing_period_records=true
  assert.equal(S.segments(f).reason,'전후반 종료 기록 미확인')
})

test('Repeated spells count once per match and rates use combined playing time',()=>{
  const a=timedFixture(),b=timedFixture()
  b.id=2
  b.formations[1].changes=[]
  b.formations[1].preset_candidates=[]
  b.formations[1].reconciled=false
  const {groups,matches,excluded}=S.byTactic([a,b,fixture(3)])
  assert.equal(matches,2)
  assert.equal(excluded.size,1)
  const basic=groups[0]
  assert.deepEqual(ids(basic.list),[1,2])
  assert.equal(basic.count,3)
  assert.equal(basic.minutes,132)
  assert.deepEqual(basic.total,{gf:1,ga:3,shots:4,allowed:1,chances:3,conceded:0})
  assert.equal(basic.per90.shots,360/132)
})

test('Ambiguous clocks, orders or partial event sets cannot pad the sample',()=>{
  for(const breakData of [
    f=>delete f.formations[1].clock,
    f=>f.preset_matches_opening=false,
    f=>f.formations[1].reconciled=false,
    f=>f.formations[1].clock.end_tick+=7200,
    f=>f.formations[1].changes[0].tick=2400,
    f=>f.formations[1].changes[0].tactic=null,
    f=>f.goals[0].event_tick=null,
    f=>f.shot_events[0].second=58,
    f=>f.sides[1].detail.shots_by_period=[1,2,0,0],
    f=>f.chance_events.pop(),
    f=>f.chance_events[0].tick=11302,
    f=>f.chance_events[0].tick=22138
  ]){
    const f=timedFixture()
    breakData(f)
    assert.equal(S.byTactic([f]).groups.length,0,String(breakData))
  }
})
test('Partial timelines stop before an unlabelled change or a verified departure',()=>{
  for(const reason of ['dismissal','unreplaced','unnamed']){
    const f=timedFixture(),t=f.formations[1]
    t.cut={tick:2400,reason}
    if(reason==='unnamed')t.changes.unshift({tick:2400,tactic:null})
    else t.reconciled=false
    const r=S.segments(f),a=S.byTactic([f])
    assert.deepEqual(r.rows.map(x=>[x.key,x.ticks,x.gf,x.ga,x.shots,x.chances]),[['Basic',2400,0,1,1,0]])
    assert.equal(r.cut.at,'10:00')
    assert.equal(r.unassigned.length,1)
    assert.equal(r.unassigned[0].gf,1)
    assert.equal(r.unassigned[0].chances,2)
    assert.equal(r.orders.length,0)
    assert.equal(a.partial,1)
    assert.equal(a.unassigned,19680)
    assert.equal(a.groups.length,1)
    assert.equal(a.groups[0].minutes,10)
    assert.equal(S.byTactic([f],'','switched').matches,0)
    f.chance_events.pop()
    assert.equal(S.byTactic([f]).matches,0)
  }
})

function compactFixture(){
  const f=timedFixture()
  f.formations[1]={missing_period_records:true,no_orders:{same_slots:true,interval_sub_tick:11258}}
  f.goals[0].event_tick=11279
  f.goals[2].event_tick=22138
  f.shot_events.push({side:0,tick:22140,minute_zero_based:90,second:0})
  f.sides[0].shots++
  f.sides[0].detail.shots_by_period[1]++
  return f
}
test('Play method requires evidence from our own side, independent of switches and coverage',()=>{
  const direct=timedFixture(),instant=compactFixture(),other=fixture(3)
  direct.formations[1].changes=[]
  direct.formations[1].preset_candidates=[]
  direct.formations[1].cut={tick:7000,reason:'dismissal'}
  other.formations=[{missing_period_records:true},instant.formations[1]]
  assert.deepEqual([direct,instant,other].map(S.playMode),['direct','instant','unknown'])
  const games=[direct,instant,other]
  const subsets=Object.keys(S.playLabels).map(method=>S.filtered(games,{method}))
  assert.deepEqual(subsets,[[direct],[instant],[other]])
  assert.deepEqual(S.filtered(games,{method:'instant',venue:'0'}),[])
  assert.deepEqual(S.filtered(games,{method:'direct',venue:'1',tactic:'t:Basic'}),[direct])
  assert.equal(S.byTactic(games).partial,1)
  other.formations[0]={play_mode_hint:'direct'}
  assert.equal(S.playMode(other),'direct')
  assert.equal(S.byTactic([other]).matches,0)
  instant.formations[1].clock=direct.formations[1].clock
  assert.equal(S.playMode(instant),'unknown')
  assert.equal(S.byTactic([instant],'','','regular').matches,0)
})
test('Regular time separates the same opening preset by method without duplicate matches',()=>{
  const a=timedFixture(),b=compactFixture()
  b.id=2
  const {groups,matches}=S.byTactic([a,b],'','','regular')
  assert.equal(matches,2)
  assert.deepEqual(groups.map(g=>[g.tactic,g.method,g.minutes,ids(g.list),g.total.ga]),[
   ['Basic','direct',90,[1],2],['Basic','instant',90,[2],0]
  ])
  assert.notEqual(groups[0].key,groups[1].key)
  assert.equal(S.byTactic([a,b],'','','missing').matches,1)
})
test('Unnamed mentality adjustments stay with the active preset, different instructions stop attribution',()=>{
  const f=timedFixture(),t=f.formations[1]
  const settings={team_bits:[5,95],mentality_code:6,setting_14_code:2}
  Object.assign(f.recorded_preset,settings)
  t.team_orders=[{...settings,tick:1000,named:false,mentality_code:7},
    {...settings,tick:2500,named:true,team_bits:[3,6]},
    {...settings,tick:3000,named:false,team_bits:[3,6],setting_14_code:1}]
  const report=S.segments(f)
  assert.equal(report.cut,null)
  assert.equal(report.orders.length,3)
  assert.deepEqual(report.adjustments.map(e=>[e.at,e.changed,e.from,e.to,e.setting]),[
   ['04:10',false,6,7,false],['12:30',false,6,6,true]
  ])
  t.team_orders[2].team_bits=[5,95] // Even an exact match to the opener is not a name.
  const adjusted=S.segments(f)
  assert.equal(adjusted.cut.at,'12:30')
  assert.deepEqual(adjusted.rows.map(r=>[r.key,r.stop]),[['Basic',2400],['Wide',3000]])
  assert.equal(S.byTactic([f]).partial,1)
  assert.equal(S.byTactic([f],'','','regular').groups[0].minutes,90)
  t.cut={tick:2600,reason:'unreplaced'}
  assert.equal(S.segments(f).cut.reason,'교체 없는 이탈')
})
test('A missing order stream can only contribute to the separate regular-time baseline',()=>{
  const f=compactFixture()
  assert.equal(S.byTactic([f]).matches,0)
  const regular=state=>S.segments(f,state,'','regular')
  const {rows}=regular()
  assert.deepEqual(rows.map(r=>[r.from,r.to,r.score,r.gf,r.ga,r.shots,r.allowed]),[
    ['00:00','45:00','0–0',1,0,2,0],['45:00','90:00','1–1',0,0,1,0]
  ])
  assert.equal(regular('level').rows.at(-1).ticks,10800)
  assert.equal(regular('lead').rows.length,1)
  assert.equal(S.byTactic([f],'','','regular').groups[0].minutes,90)
  f.formations[1].no_orders.interval_sub_tick=null
  assert.equal(regular().rows.length,0)
  f.shot_events.at(-1).tick++ // Now both extremal sub-second offsets exist.
  assert.equal(regular().rows.length,2)
  f.sides[0].detail.shots_by_period=[0,2,0,0]
  assert.equal(regular().rows.length,0)
})
test('Extra time, bad period totals and incomplete events cannot bias the opening reference',()=>{
  const f=compactFixture()
  f.shot_events.push({side:0,tick:24120,minute_zero_based:97,second:30})
  f.sides[0].shots++
  f.sides[0].detail.shots_by_period[2]++
  const report=()=>S.byTactic([f],'','','regular')
  assert.equal(report().groups[0].total.allowed,0)
  for(const mutate of [
    x=>x.shot_events[3].second++,
    x=>x.shot_events.at(-1).tick=21880,
    x=>x.sides[0].detail.shots_by_period[2]++,
    x=>x.preset_matches_opening=false,
    x=>x.goals.pop(),
    x=>x.chance_events.pop(),
    x=>x.formations[1].no_orders.interval_sub_tick+=5
  ]){
    const x=structuredClone(f)
    mutate(x)
    assert.equal(S.byTactic([x],'','','regular').matches,0,String(mutate))
  }
})
test('Season boundaries, away-side totals, target pace and missing fields',()=>{
  assert.equal(S.yearOf('2024-06-30'),2023)
  assert.equal(S.yearOf('2024-07-01'),2024)
  assert.equal(S.yearOf('2024-01-01',1),2024)
  const games=sequence(3)
  A.team(games[1]).score=5
  A.team(games[2]).score=4
  A.team(games[1]).on_target=null
  const stats=S.summarize(games)
  assert.equal(stats.n,3)
  assert.deepEqual([stats.win,stats.draw,stats.loss],[2,0,1])
  assert.deepEqual([stats.goals,stats.against,stats.shots],[10,6,24])
  assert.equal(stats.accuracy,null)
  assert.equal(stats.conversion,1000/24)
  assert.equal(stats.chances,null)
  assert.deepEqual(S.group(games,S.band).map(g=>g.key),['0~2골','5골 이상','3~4골'])
  const target=S.pace(stats,20,4)
  assert.equal(target.gap,-5)
  assert.equal(target.required,10)
  assert.equal(target.expected,40/3)
  assert.equal(S.pace(stats,8,4).required,0)
  assert.equal(S.pace(stats,20,3).required,null)
  assert.equal(S.pace(stats,20,2),null)
  assert.equal(S.pace(stats,20,4,true).expected,null)
  assert.equal(S.pace(stats,20,4,true).required,null)
  assert.equal(S.summarize([]).goals,null)
})

test('Season version and preset matching are distinct from shape and actual usage',()=>{
  const games=sequence(4)
  games.forEach((f,i)=>{
    f.tactics=['Example mk2.'+[1,10,1,1][i]+' Basic']
    f.formations=[]
    f.formations[1-f.us]={opening:{name:'4-4-2'}}
  })
  games[2].recorded_preset={name:'Example mk2.1 Alt'}
  games[3].preset_matches_opening=false
  assert.equal(S.shape(games[1]),'4-4-2')
  assert.deepEqual(ids(S.filtered(games,{tactic:'v:mk2.1'})),[4,2])
  assert.deepEqual(ids(S.filtered(games,{tactic:'t:Example mk2.1 Basic'})),[4])
  assert.deepEqual(ids(S.filtered(games,{tactic:'v:mk2.1',venue:'1'})),[])
  assert.equal(S.preset(games[3]),'미확인')
})

test('First 30 minutes use the two FM clocks and never infer a draw from missing events',()=>{
  const f=fixture(3,1)
  f.goals=[{minute:30,side:0},{minute:31,side:1},{minute:64,side:0}]
  f.lineup=[{started:true,uid:12,starting_role:'ST',name:'Test'}]
  f.shot_events=f.sides.flatMap((s,side)=>Array.from({length:s.shots},(_,i)=>
    ({uid:12,side,minute_zero_based:i+28})))
  f.formations=[null,{reconciled:true,changes:[{minute:30},{minute:31}]}]
  const early=S.first30(f)
  assert.deepEqual([early.gf,early.ga,early.shots,early.allowed],[0,1,2,2])
  assert.equal(early.attackers[0].shots,2)
  assert.equal(early.before.length,1)
  assert.equal(early.next.minute,31)
  assert.equal(S.review([f],{blank:true}).length,1)
  f.goals[1].minute=30
  assert.equal(S.review([f],{blank:true}).length,0)
  f.goals=[]
  f.shot_events.pop()
  assert.equal(S.first30(f).shots,null)
  assert.equal(S.first30(f).gf,null)
  assert.equal(S.review([f],{blank:true}).length,0)
})

test('Player comparisons distinguish unused substitutes, absences and missing rosters by UID',()=>{
  const f=fixture(1)
  assert.equal(S.participation(f,2),'미확인')
  f.lineup=Array.from({length:13},(_,i)=>({name:'Same',uid:i+1,started:i<11,played:i<12}))
  assert.equal(S.participation(f,1),'선발')
  assert.equal(S.participation(f,12),'교체 출전')
  assert.equal(S.participation(f,13),'미출전')
  assert.equal(S.participation(f,14),'미출전')
  assert.equal(S.pair(f,1,12),'둘 다 출전')
  assert.equal(S.pair(f,13,14),'둘 다 미출전')
  f.lineup.push(f.lineup[0])
  assert.equal(S.participation(f,1),'미확인')
  assert.equal(S.pair(f,1,12),'미확인')
})

test('Role cohorts use only matched opening positions and keep multiple starters together',()=>{
  const f=fixture(2)
  f.lineup=Array.from({length:11},(_,i)=>({uid:i+1,name:'P'+i,started:true,played:true,starting_slot:'P'+i}))
  f.recorded_preset={positions:f.lineup.map((p,i)=>({position:p.starting_slot,role_hint:i>8?'AF':'X'}))}
  assert.equal(S.byRole([f],'AF')[0].key,'배정 미확인')
  f.preset_matches_opening=true
  assert.equal(S.byRole([f],'AF')[0].label,'P9 + P10')
  assert.equal(S.byRole([f],'AF')[0].stats.n,1)
  f.recorded_preset.positions[9].role_hint='DLF'
  assert.equal(S.byRole([f],'DLF')[0].label,'P9')
  f.lineup[0].starting_slot='P1'
  assert.deepEqual(S.starters(f),[])
})

test('Shot volume and conversion use a fixed competition baseline and separate zero attempts',()=>{
  const f=fixture(2)
  assert.equal(S.attack(f,{spg:9,conversion:13}),'슈팅·전환율 모두 낮음')
  assert.equal(S.attack(f,{spg:8,conversion:13}),'전환율만 낮음')
  assert.equal(S.attack(f,{spg:9,conversion:12}),'슈팅만 적음')
  assert.equal(S.attack(f,{spg:8,conversion:12.5}),'두 지표 평균 이상')
  f.sides[0].shots=0
  assert.equal(S.attack(f,{spg:8,conversion:13}),'슈팅 없음')
})

for (const count of [0,1,5,10,11]) {
  test(`Bounded windows with ${count} available games`, () => {
    const games=sequence(count)
    for (const limit of [5,10]) {
      const view=A.scope(games,{limit})
      assert.deepEqual(view.recent,games.slice(0,limit))
      assert.deepEqual(view.prior,games.slice(1,limit+1))
      if(count<2)assert.equal(view.prior.length,0)
      if(count===1)assert.equal(metric(view,'shots').average,null)
    }
  })
}

test('Past away game stays pinned and the player window uses the same competition', () => {
  const games=sequence(15)
  games[5].competition='Cup'
  const filter={league:'League',venue:'1',limit:5}
  const view=A.scope(games,filter,A.key(games[3]))
  assert.deepEqual(ids(view.prior),[8,6,4,2])
  assert.deepEqual(ids(view.recent),[12,8,6,4,2])
  assert.equal(A.team(view.fixture).id,1)
  assert.equal(metric(view,'against').current.value,4)
  assert.equal(metric(view,'targetAgainst').current.value,2)
  assert.equal(metric(view,'conceded').average,2)
  for(const g of games)g.lineup=[{uid:1,name:'Blue',played:true,started:true,goals:g.id,assists:0}]
  const p=A.players(null,null,view)[0]
  assert.equal(p.goals,32)
  assert.equal(p.starts,5)
  assert.deepEqual(ids(p.entries.map(e=>e.g)),[12,8,6,4,2])
  const refreshed=[fixture(16,1),...games]
  assert.equal(A.scope(refreshed,filter,view.pinned).fixture.id,12)
  assert.equal(A.scope(refreshed,filter).fixture.id,16)
  assert.equal(A.scope(refreshed,{venue:'0'},view.pinned).pinned,null)
  assert.deepEqual(A.scope(games,{league:'Cup',venue:'0'}).recent,[])
})

test('Ambiguous same-day opponents and future games are never counted as previous', () => {
  const games=sequence(6)
  games[1].date=games[2].date
  games[4].id=games[2].id
  const view=A.scope(games,{},A.key(games[2]))
  assert.deepEqual(view.sameDay,[games[1]])
  assert.deepEqual(view.history,games.slice(2))
  assert.deepEqual(view.prior,games.slice(3))
  assert.notEqual(A.key(games[4]),view.pinned)
  const missing=A.scope(games.slice(3),{},view.pinned)
  assert.equal(missing.pinned,null)
  assert.equal(missing.fixture,games[3])
})

test('Ratio compares totals, excludes missing pairs and computes the delta before rounding', () => {
  const games=sequence(4)
  Object.assign(A.team(games[0]),{completed:2,passes:3})
  Object.assign(A.team(games[1]),{completed:1,passes:2})
  Object.assign(A.team(games[3]),{completed:0,passes:0})
  const r=metric(A.scope(games),'passRate')
  assert.equal(r.count,2)
  assert.equal(r.average.toFixed(1),'83.3')
  assert.equal(r.change.toFixed(1),'-16.7')
  assert.match(r.samples[2].reason,/0회/)
  A.team(games[0]).passes=0
  assert.equal(metric(A.scope(games),'passRate').change,null)
})

test('Zero shots count but do not contribute to rates. Missing attempts are not backfilled', () => {
  const games=sequence(9)
  Object.assign(A.team(games[1]),{shots:0,on_target:0})
  A.team(games[2]).on_target=null
  A.team(games[6]).shots=100
  const view=A.scope(games,{limit:5})
  assert.equal(metric(view,'shots').average,6.4)
  assert.equal(metric(view,'target').count,4)
  assert.equal(metric(view,'accuracy').count,3)
  assert.equal(metric(view,'accuracy').average,37.5)
  assert.equal(metric(view,'conversion').count,4)
  A.team(games[0]).shots=0
  assert.equal(metric(view,'accuracy').current.value,null)
  assert.equal(metric(view,'conversion').change,null)
})

test('Same name with distinct UIDs, unused substitutes and missing appearances stay separate', () => {
  const games=sequence(8)
  const player=(uid,played,started)=>({uid,name:'Test Player',played,started,goals:1,assists:0})
  games[0].lineup=[player(1,true,true),player(2,false,false)]
  games[1].lineup=[player(1,true,false),player(3,false,false)]
  games[6].lineup=[player(4,true,true)]
  const squad={players:[{'이름':'Test Player'},{'이름':'Other'}]}
  const save={players:[{name:'Test Player',uid:1,ca:100},{name:'Other',uid:5,ca:120}]}
  const players=A.players(squad,save,A.scope(games,{limit:5}))
  const find=uid=>players.find(p=>p.uid===uid)
  assert.deepEqual([find(1).starts,find(1).subs,find(1).goals],[1,1,2])
  assert.equal(find(1).ca,100)
  assert.equal(find(2).ca,undefined)
  assert.equal(find(2).starts,0)
  assert.equal(find(2).goals,0)
  assert.equal(find(3).named,1)
  assert.equal(find(4).named,0)
  assert.equal(find(5).goals,null)
  save.players.push({name:'Test Player',uid:2,ca:110})
  const ambiguous=A.players(squad,save,A.scope(games))
  assert.ok(ambiguous.filter(p=>p.name==='Test Player').every(p=>p.ca==null))
})

test('A projected roster binds namesakes by save ID and keeps past appearances separate',()=>{
  const squad={players:[{'이름':'Lee','나이':'17'},{'이름':'Lee','나이':'23','현재 기량':'135'}],save_uids:[8,2]}
  const save={players:[
    {name:'Lee',uid:2,ca:137,pa:151,identity:{baseline:true}},
    {name:'Lee',uid:8,ca:112,pa:180,identity:{baseline:false,relation:'first_team'}},
    {name:'Next',uid:5,ca:130,pa:160,identity:{baseline:false,relation:'future_link_candidate'}}
  ]}
  const game=fixture(1,0)
  game.lineup=[{name:'Lee',uid:2,played:true,started:true,goals:1,assists:0},{name:'Gone',uid:9,played:false}]
  const data=A.players(squad,save,A.scope([game]))
  assert.deepEqual(data.map(p=>[p.uid,p.ca,p.named,!!p.html]),[[8,112,0,true],[2,137,1,true],[9,undefined,1,false]])
  assert.equal(data[0].base,null)
  assert.equal(data[1].base,2)
  assert.deepEqual(A.players(squad,save,A.scope([]),true).map(p=>p.uid),[8,2,5])
})

test('Home always scores on the left and the verdict follows our team', () => {
  for (const us of [0,1]) {
    for (const [home,away,result] of [[0,2,'패승'],[3,1,'승패'],[1,1,'무무']]) {
      const g=fixture(1,us)
      g.sides[0].score=home
      g.sides[1].score=away
      assert.deepEqual(A.scoreline(g),{home,away,verdict:result[us]})
    }
  }
})

test('Board visibility is independent of a running game and past observations', () => {
  const r={state:'collecting',expires_unix_ms:100,observed:{score:[3,1]},screen:{}}
  assert.equal(A.connection(r,false,99).board,'전광판 대기')
  r.screen.board={}
  assert.equal(A.connection(r,false,99).board,'전광판 감지')
  r.screen.kind='replay'
  assert.equal(A.connection(r,false,99).board,'기록 보류')
  assert.equal(A.connection(r,false,100).stale,true)
  assert.equal(A.connection(r,true,10).board,'오프라인')
  for(const state of ['waiting','error','stopped','paused']){
    const c=A.connection({...r,state},false,20)
    assert.equal(c.board,'읽기 중지')
    assert.equal(c.online,false)
  }
})

test('Search and appearances distinguish unmatched, unused and played', () => {
  assert.equal(A.fold('Álex Lee'),A.fold('alexlee'))
  assert.equal(A.fold('가 나'),A.fold('가나'))
  const g=fixture(1)
  g.lineup=[{uid:1,played:false},{uid:2,played:true,goals:0,assists:0}]
  const players=['가','나','다'].map((name,i)=>({name,uid:i+1}))
  const squad={players:players.map(p=>({'이름':p.name}))}
  const list=A.players(squad,{players},A.scope([g]))
  assert.deepEqual(list.map(p=>p.appearances),[0,1,null])
  assert.equal(list[0].search,A.fold('가'))
})

test('Goals near a tactical change stay unattributed and totals reconcile on both sides',()=>{
  const f=fixture(3,1)
  const first={name:'4-3-3'},second={name:'3-4-1-2'}
  f.goals=[{side:0,minute:16},{side:1,minute:46},{side:0,minute:80}]
  f.formations=[null,{opening:first,closing:second,reconciled:true,changes:[
    {minute:45,added:1,shape:second},{minute:64,shape:first},{minute:72,shape:second}
  ]}]
  const before=JSON.stringify(f)
  const result=A.phases(f,1)
  assert.ok(result.valid)
  assert.deepEqual(result.unassigned,[f.goals[1]])
  assert.deepEqual(result.rows.map(r=>r.score),[[1,0],[0,0],[0,0],[1,0]])
  assert.equal(JSON.stringify(f),before)
  assert.equal(A.phases(f,0).valid,false)
  f.formations[1].changes[1].minute=null
  assert.equal(A.phases(f,1).valid,false)
  f.formations[1].changes[1].minute=30
  assert.equal(A.phases(f,1).valid,false)
  f.formations[1].changes[1].minute=60
  f.sides[0].score=0
  assert.equal(A.phases(f,1).valid,false)
  assert.deepEqual(A.phases(fixture(1),0).rows,[])
})

test('Interval shots need fresh cumulative pairs, possession is a snapshot',()=>{
  const p=(time,score,shots)=>({observed_unix_ms:time,score,metrics:{shots,possession:[55,45]}})
  const r={last_seen_unix_ms:4,score:[2,1],shots:{values:[10,7],observed_unix_ms:3},
    formations:[[],[p(1,[0,1],[2,4]),p(2,[1,1],[8,6])]]}
  const [a,b]=A.observedPhases(r,1)
  assert.deepEqual(a.goals,[1,0])
  assert.deepEqual(a.shots,[6,2])
  assert.deepEqual(a.possession,[55,45])
  assert.equal(a.target,null)
  assert.equal(b.shots,null)
  r.shots.observed_unix_ms=4
  assert.deepEqual(A.observedPhases(r,1)[1].shots,[2,1])
  r.shots.values=[0,1]
  assert.equal(A.observedPhases(r,1)[1].shots,null)
  assert.deepEqual(A.observedPhases(r,0),[])
})

test('Replay advances the home and away scores in match order including stoppage time',()=>{
  for(const us of [0,1]){
    const f=fixture(1,us)
    const goals=[{minute:12,side:us},{minute:45,added:3,side:1-us},{minute:46,side:1-us}]
    f.goals=goals.map(Object.freeze)
    const steps=A.goalFrames(f)
    assert.deepEqual(steps.map(s=>s.label),['선제골','동점골','역전골'])
    assert.deepEqual(steps.map(s=>s.score),[[1-us,us],[1,1],[1+us,2-us]])
    assert.deepEqual(steps.map(s=>[s.minute,s.added,s.side]),[[12,0,us],[45,3,1-us],[46,0,1-us]])
    assert.deepEqual(f.goals,goals)
  }
})

test('Equal timestamps are one step, with no fictitious lead or comeback',()=>{
  const f=fixture(2)
  f.goals=[{minute:90,side:1},{minute:90,side:0},{minute:90,added:1,side:1}]
  const steps=A.goalFrames(f)
  assert.equal(steps.length,2)
  assert.deepEqual(steps[0].score,[1,1])
  assert.equal(steps[0].side,null)
  assert.equal(steps[0].goals.length,2)
  assert.equal(steps[1].label,'앞서가는 골')
  f.goals=[{minute:45,side:1},{minute:45,side:1},{minute:90,side:0}]
  assert.deepEqual(A.goalFrames(f).map(s=>s.score),[[0,2],[1,2]])
  assert.equal(A.goalFrames(f)[1].label,'추격골')
})

test('No replay for missing or inconsistent scores and uncertain clocks',()=>{
  const f=fixture(3)
  const goals=[{minute:45,added:2,side:0},{minute:67,side:1},{minute:90,side:1}]
  assert.deepEqual(A.goalFrames(f),[])
  assert.deepEqual(A.goalFrames({...f,goals:[],sides:[{score:0},{score:0}]}),[])
  assert.deepEqual(A.goalFrames({...f,goals:goals.slice(0,2)}),[])
  for(const bad of [{side:0},{side:2},{minute:0},{minute:44},{minute:45,added:1},
                    {minute:155},{minute:null},{added:-1},{added:2.5},{added:'2'}]){
    assert.deepEqual(A.goalFrames({...f,goals:[goals[0],{...goals[1],...bad},goals[2]]}),[])
  }
  const ten=Array.from({length:10},(_,i)=>({side:0,minute:1+i}))
  const steps=A.goalFrames({goals:ten,sides:[{score:10},{score:0}]})
  assert.equal(steps.length,10)
  assert.equal(steps.at(-1).label,'추가골')
  assert.deepEqual(steps.at(-1).score,[10,0])
})

test('Opposite editions share a final result and a confirmed turning point',()=>{
  const game=fixture(1)
  game.goals=[{minute:7,side:0},{minute:78,side:1},{minute:90,added:3,side:1,scorer:'Example'}]
  const story=A.matchStory(game)
  assert.equal(story.time,'90+3′')
  assert.equal(story.winner,1)
  assert.match(story.editions[0].headline,/놓친/)
  assert.match(story.editions[1].headline,/뒤집다/)
  assert.match(story.editions[0].detail,/상대 팀/)
  assert.match(story.editions[1].detail,/우리 팀/)
  game.goals=[{minute:2,side:1},{minute:6,side:1},{minute:88,side:0}]
  assert.equal(A.matchStory(game).time,'2′')
  game.goals=[]
  assert.equal(A.matchStory(game).swing,undefined)
  for(const team of game.sides)Object.assign(team,{score:0,on_target:null,shots:0,passes:0,completed:0})
  const draw=A.matchStory(game)
  assert.equal(draw.winner,null)
  assert.match(draw.editions[game.us].headline,/무승부/)
  assert.match(draw.editions[1-game.us].headline,/득점도 없었다/)
  assert.equal(A.matchStory({...game,date:'2024-02-28'}).issue,'2024-02-29')
  assert.equal(A.matchStory({...game,date:'2024-12-31'}).issue,'2025-01-01')
  assert.doesNotMatch(draw.editions[0].numbers,/패스 성공률|유효 슈팅/)
  assert.equal(draw.metric.name,'슈팅')
})

test('The season map uses all competitions and breaks runs on ambiguous dates',()=>{
  const games=sequence(6)
  for(const f of games)f.sides[f.us].score=3
  games[1].competition='Test Cup'
  games[3].date=games[2].date
  const route=A.seasonRoute(games)
  assert.equal(route.lines.length,2)
  assert.equal(route.stops[0].game,games.at(-1))
  assert.equal(route.stops.at(-1).game,games[0])
  assert.deepEqual(route.stops.map(s=>s.run),[1,2,0,0,1,2])
  assert.equal(route.stops[route.best].run,2)
  assert.equal(A.seasonRoute([]).best,-1)
  assert.deepEqual(ids(games),[6,5,4,3,2,1])
})

function encounter(day,us=0,rival=202){
  const f=fixture(day,us,us?'League':'Cup')
  A.team(f).club_uid=101
  A.opponent(f).club_uid=rival
  return f
}

test('Rematch finds the nearest earlier meeting across venues and competitions outside the window',()=>{
  const last=encounter(4,1),current=encounter(23)
  const games=[encounter(24),current,encounter(23),...Array.from({length:15},(_,i)=>encounter(22-i,0,444)),encounter(1),last]
  const filtered=A.scope(games,{league:'Cup',venue:'0',limit:5},A.key(current))
  const order=ids(games)
  assert.equal(A.rematch(games,filtered.fixture).previous,last)
  assert.deepEqual(ids(games),order)
  assert.equal(A.rematch(games,last).previous.id,1)
  assert.equal(A.rematch(games,games.at(-2)).reason,'이전 맞대결 없음')
})

test('Rematch never guesses club identity or the order of tied fixtures',()=>{
  const current=encounter(20),old=encounter(2),unknown=encounter(9,1,null)
  const elsewhere=encounter(11),namesake=encounter(10,1,300),otherTeam=encounter(12)
  A.team(elsewhere).club_uid=999
  A.team(otherTeam).id=888
  A.opponent(namesake).name=A.opponent(current).name='United'
  const sample=[current,elsewhere,otherTeam,namesake,unknown,{...old,date:'2024-02-19x'},old]
  const found=A.rematch(sample,current)
  assert.equal(found.previous,old)
  assert.ok(found.incomplete)
  assert.equal(A.rematch(sample,unknown).reason,'구단 ID 미확인')
  assert.equal(A.rematch([unknown],current).reason,'이전 구단 기록 미확인')
  assert.equal(A.rematch([old,{...old,id:55}],current).reason,'맞대결 순서 미확인')
  assert.equal(A.rematch([old,{...old,competition:'Other'}],current).reason,'경기 기록 충돌')
  assert.equal(A.rematch([old,{...current,id:20,us:1}],current).previous,old)
  assert.equal(A.rematch([old,structuredClone(old)],current).previous,old)
})

test('Rematch keeps the home score order, uses our perspective for stats and rounds the difference once',()=>{
  const a=encounter(2,1),b=encounter(12)
  Object.assign(A.team(a),{shots:10,on_target:0,completed:2,passes:3})
  Object.assign(A.team(b),{shots:16,on_target:7,completed:5,passes:6})
  Object.assign(A.opponent(a),{shots:14})
  Object.assign(A.opponent(b),{shots:9})
  const pair=A.rematch([b,a],b)
  assert.deepEqual(pair.stats.map(x=>[x.label,x.before,x.after,x.change]),[
    ['슈팅',10,16,6],['유효 슈팅',0,7,7],['허용 슈팅',14,9,-5],['패스 성공률',66.7,83.3,16.7]
  ])
  assert.equal(A.scoreline(pair.previous).home,2)
  A.team(a).on_target=null
  A.team(b).passes=0
  const missing=A.rematch([a],b).stats
  assert.deepEqual([missing[1].before,missing[1].after,missing[1].change],[null,7,null])
  assert.deepEqual([missing[3].before,missing[3].after,missing[3].change],[66.7,null,null])
})

function rematchXI(day,us=0){
  const f=encounter(day,us)
  const roles=['GK','DL','DC','DC','DR','MC','MC','MC','AML','AMR','ST']
  f.lineup=roles.map((role,i)=>({
    name:'Player '+i,uid:i+1,started:true,played:true,starting_role:role,
    goals:0,assists:0,shots:2,on_target:0
  }))
  f.formations=[{},{}]
  f.formations[us]={opening:{name:'4-3-2-1',roles:roles.slice(1)}}
  return f
}

test('Rematch counts changes once, links past appearances by UID and distinguishes a changed opening role',()=>{
  const a=rematchXI(2,1),b=rematchXI(12)
  const lineup=()=>A.rematch([a],b).lineup
  assert.equal(lineup().shared.length,11)
  b.lineup[6].starting_role='AMC'
  b.formations[0].opening.roles[5]='AMC'
  for(const i of [4,7,10])b.lineup[i].uid+=100
  b.lineup.push({...a.lineup[4],started:false,played:false,starting_role:null})
  a.lineup.push({...b.lineup[7],started:false,starting_role:null})
  const xi=lineup()
  assert.equal(xi.shared.length,8)
  assert.deepEqual(xi.onlyBefore.map(p=>p.uid),[5,8,11])
  assert.deepEqual(xi.onlyAfter.map(p=>p.uid),[105,108,111])
  assert.deepEqual(xi.moved.map(p=>p.uid),[7])
  assert.equal(xi.onlyBefore[0].after.played,false)
  assert.equal(xi.onlyAfter[1].before.started,false)
  assert.equal(xi.onlyAfter[2].before,undefined)
  assert.equal(xi.hasPitch,true)
  for(const p of b.lineup.slice(0,11))p.uid+=200
  assert.equal(lineup().onlyAfter.length,11)
  assert.equal(lineup().shared.length,0)
})

test('Rematch keeps usable records when formation evidence or starters are incomplete',()=>{
  const a=rematchXI(1),b=rematchXI(11,1)
  const compare=()=>A.rematch([a],b)
  b.formations[1].opening.roles[2]='ML'
  assert.equal(compare().lineup.hasPitch,false)
  assert.equal(compare().lineup.shared.length,11)
  assert.equal(compare().lineup.moved,null)
  b.formations[1]=a.formations[0]
  b.lineup[2].starting_role=null
  assert.equal(compare().lineup.hasPitch,false)
  for(const damage of [f=>f.lineup.pop(),f=>f.lineup[1].played=false,
     f=>f.lineup[1].uid=0,f=>f.lineup.push({...f.lineup[0]}),f=>delete f.lineup]){
    const bad=rematchXI(2)
    damage(bad)
    const pair=A.rematch([bad],b)
    assert.equal(pair.stats.length,4)
    assert.equal(pair.lineup.shared,null)
    assert.equal(pair.lineup.hasPitch,false)
    assert.ok(pair.lineup.players.some(p=>p.uid===3&&p.after))
  }
  b.lineup.push({...b.lineup[3]})
  assert.equal(compare().lineup.players.find(p=>p.uid===4).after,undefined)
})

const T = require('../web/training.js')
test('Calendar names separate dated sessions, preset inferences and unseen codes',()=>{
  const codes=[0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,16,100,101,102,103,104,105,200,201,202,203,204,205,206,207,208,209,210,211,212,213,214,215,220,221,222,300,302,305,401]
  assert.deepEqual(codes.filter(n=>T.name(n).startsWith('코드')),[])
  assert.deepEqual(codes.filter(n=>T.name(n).endsWith('*')),[7,8,9,210,213,305,401])
  assert.deepEqual([102,203,221,104,401].map(n=>T.name(n)),['수비 형태','압박 수비','앞으로 나아가서 수비','실전 연습','팀 결속력*'])
  assert.equal(T.name(7,{7:'확인함'}),'확인함')
  assert.equal(T.name(13,{13:'확인함'}),'경기')
  assert.equal(T.name(777),'코드 777')
})

test('Training report reads split Windows OCR lines and separates tentative roster links',()=>{
  const roster=['Alan Jackson','Peter Ward','Patrick Wilkins','가나다'].map((name,i)=>({uid:i+1,name}))
  const lines=[
    {x:20,y:140,text:'Other player'},
    {x:500,y:92,text:'몇몇 선수가 후련 수준에 대해서 불만을 표시했습니다'},
    {x:1370,y:138,text:'후련 수준이 낮아서 불만이다'},
    {x:501,y:140,text:'A_lan_Jackgon, Peter_Ward, Pat_ri_ck Wi_lki,s, 가나다 모두 현재 후련에 불만족스럽다고 합니다. 대부분 현재 받고 있는'}
  ]
  const report=T.readMail(lines,roster)
  assert.equal(report.reason,'다수의 사유 · 훈련 수준이 낮음')
  assert.deepEqual(report.members.map(m=>[m.uid,m.exact]),[[1,false],[2,true],[3,false],[4,true]])
  assert.equal(report.unmatched,0)
  assert.equal(T.readMail(lines.slice(2),roster),null)
  assert.equal(T.readMail(lines.slice(0,3),roster),null)
  assert.equal(T.readMail([{x:0,y:0,text:'훈련에 대해 보고 · 훈련 수준이 낮아서 불만이다'}],roster),null)
  lines[2].text='훈련 수준이 낮아서 불만이 아니다'
  assert.equal(T.readMail(lines,roster).reason,'사유 미확인')
  const ambiguous=T.readMail(lines,roster.concat([{uid:7,name:'Peter Ward'},{uid:8,name:'Alan Jackjon'}]))
  assert.equal(ambiguous.unmatched,2)
  assert.deepEqual(ambiguous.members.map(m=>m.uid),[3,4])
})

function trainingWeek(start,name='Two'){
  return {start,name,sessions:Array.from({length:7},()=>[11,11,11])}
}
test('Training separates game, travel, recovery and unknown slots across a year boundary',()=>{
  const a=trainingWeek('2024-12-30'),b=trainingWeek('2025-01-06')
  a.sessions[2]=[11,14,11]
  a.sessions[3]=[12,10,11]
  a.sessions[4]=[209,55000,105]
  a.sessions[6]=[11,13,11]
  assert.equal(T.current([a,b],'2025-01-05'),0)
  assert.equal(T.current([a,b],'2025-01-06'),1)
  assert.equal(T.current([a,b],'2025-01-13'),-1)
  assert.deepEqual(T.inspect([a,b],0).totals,{work:1,match:2,review:1,travel:1,unknown:1,recovery:1,rest:14})
  assert.match(T.inspect([a],0).checks.join(),/확인 불가/)
  b.sessions[0]=[12,11,11]
  for(const i of [0,1])assert.match(T.inspect([a,b],i).checks.join(),/01.06.*회복 없음.*이동일/)
  b.sessions[0][1]=10
  for(const i of [0,1])assert.deepEqual(T.inspect([a,b],i).checks,[])
})

test('Training compares days relative to games, counts duplicate sessions and scopes exceptions',()=>{
  const a=trainingWeek('2025-01-06'),b=trainingWeek('2025-01-13')
  a.sessions[1]=[202,103,105]
  a.sessions[2]=[11,14,11]
  a.sessions[3]=[10,11,11]
  b.sessions[3]=[103,202,105]
  b.sessions[4]=[11,13,11]
  b.sessions[5]=[10,11,11]
  assert.deepEqual(T.compare(b,a,{}),[])
  b.sessions[3]=[12,103,202]
  assert.match(T.compare(b,a,{}).join(),/다이렉트 공격 시간 변경/)
  b.sessions[3]=[103,202,105]
  a.sessions[1][2]=202
  b.sessions[3][2]=12
  const prefs={references:{Two:a},exceptions:{},labels:{}}
  let diff=T.inspect([b],0,prefs)
  assert.match(diff.diffs.join(),/다이렉트 공격 누락.*이동일/)
  prefs.exceptions[b.start]=diff.fingerprint
  assert.equal(T.inspect([b],0,prefs).accepted,true)
  b.sessions[0][0]=202
  diff=T.inspect([b],0,prefs)
  assert.equal(diff.accepted,false)
  assert.match(diff.diffs.join(),/01.16 다이렉트 공격 → 01.13/)
  b.sessions[0][0]=555
  assert.match(T.inspect([b],0,prefs).diffs.join(),/대조 보류/)
  prefs.labels[555]='직접 지정'
  assert.match(T.inspect([b],0,prefs).diffs.join(),/직접 지정 추가/)
  assert.equal(T.inspect([b],0,prefs).totals.work,3)
})
