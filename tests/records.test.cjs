'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const R=require('../web/records.js')

function fixture(id,date,minutes=[],us=0){
 const home={id:10,club_uid:110,name:'Home',score:minutes.length,shots:10,on_target:5}
 const away={id:20,club_uid:120,name:'Away',score:0,shots:2,on_target:1}
 const lineup=[1,2,3].map(uid=>({uid,name:'Player '+uid,started:true,played:true,goals:0,assists:0,starting_slot:['STCL','STCR','AMC'][uid-1]}))
 const goals=minutes.map((minute,i)=>{
  const scorer=lineup[i%3],provider=lineup[(i+1)%3]
  scorer.goals++;provider.assists++
  return {minute,added:0,side:us,scorer_uid:scorer.uid,scorer:scorer.name,path:{assist_uid:provider.uid}}
 })
 return {id,date,us,lineup,goals,competition:'English Premier League',competition_uid:11,tactics:[],sides:us?[away,home]:[home,away]}
}
test('same competition, clubs, season and ground only, not the last meeting',()=>{
 const f=fixture(7,'2026-08-01',[3,11,21,44,46,56,72,82])
 const old=fixture(2,'2025-10-20',[7,17,69,85])
 const other=[fixture(4,'2025-12-28',[1,5],1),{...old,id:3,competition_uid:50},fixture(1,'2024-10-21')]
 const all=[f,...other,old]
 const race=R.race(all,f)
 assert.equal(race.games[1],old)
 assert.equal(race.record.time,'46′')
 assert.deepEqual(R.clock(race.timeline)[45].scores,[[4,0],[2,0]])
 assert.equal(R.clock(race.timeline)[46].scores[0][0],5)
 assert.deepEqual(race.timeline.find(t=>t.time==='44′').scores,[[4,0],[2,0]])
 assert.deepEqual(R.seasonRace(all,[f],7),{n:1,total:1,points:0,goals:4,conceded:0})
 assert.equal(R.race([f,...other],f),null)
 assert.equal(R.race([...all,{...old,id:9}],f),null)
 assert.equal(R.race([...all,{...f,id:8}],f),null)
 old.sides[1].club_uid=244
 assert.equal(R.race(all,f),null)
})
test('away, scoreless, added time, simultaneous goals and bad clocks',()=>{
 const f=fixture(5,'2026-01-21',[45,45,46],1),old=fixture(3,'2025-08-01',[45],1)
 f.goals[0].added=f.goals[1].added=old.goals[0].added=2
 const all=[f,old]
 assert.equal(R.race(all,f),null)
 const race=R.race(all,f,1)
 assert.deepEqual(race.timeline.map(s=>s.time),['시작','45+2′','46′','종료'])
 assert.deepEqual(R.clock(race.timeline).slice(45,48).map(s=>s.time),['45′','45+2′','46′'])
 assert.deepEqual(race.timeline[1].scores,[[0,2],[0,1]])
 assert.equal(race.record.name,null)
 f.goals[2].minute=97
 assert.equal(R.race(all,f,1),null)
 f.goals.pop()
 assert.equal(R.race(all,f,1),null)
 const x=fixture(7,'2026-09-01'),y=fixture(8,'2025-09-01')
 assert.equal(R.race([x,y],x).timeline.length,2)
 assert.equal(R.race([x,{...y,goals:null}],x),null)
})
test('duo counts by ID, keeps original scores and co-leaders, separates unverified goals',()=>{
 const f=fixture(9,'2026-08-01',[12,35,35,52])
 const g=fixture(10,'2026-08-03',[5,23,57])
 const bad=fixture(11,'2026-08-04',[60])
 bad.goals[0].path=null
 f.lineup[1].name=f.lineup[0].name
 const d=R.duos([g,bad,f])
 assert.deepEqual([d.n,d.games,d.linked,d.missing,d.total],[2,3,7,1,8])
 assert.deepEqual(d.rows.map(p=>p.count),[3,2,2])
 assert.equal(d.rows[0].ba,3)
 assert.equal(d.rows[0].clips[1].frame.score[0],4)
 assert.equal(d.rows[1].clips[0].frame.goals.length,2)
 assert.equal(R.partners(d.rows,1,false)[0].other.uid,2)
 assert.equal(R.partners(d.rows,1,true)[0].other.uid,3)
 const chart=R.pitch([f,g],d.rows)
 assert.equal(chart.nodes.length,3)
 assert.equal(chart.edges[0].count,3)
 assert.equal(R.duos([f,f]).rows.length,0)
})
test('own goals, wrong assists, missing players and equal contributions',()=>{
 const f=fixture(3,'2026-09-03',[10,25])
 f.goals[1].kind=1
 f.lineup[2].assists=0
 assert.equal(R.duos([f]).linked,1)
 f.goals[0].path.assist_uid=1
 assert.equal(R.duos([f]).linked,0)
 f.goals[0].path.assist_uid=3
 assert.equal(R.duos([f]).linked,0)
 f.goals[0].path.assist_uid=2
 f.lineup[1].played=false
 assert.equal(R.duos([f]).linked,0)
 const x=fixture(8,'2026-09-05',[10,10])
 x.goals[1].scorer_uid=1
 const d=R.duos([x])
 assert.equal(R.partners(d.rows,1,false).length,2)
})
function striker(uid,year,pattern){
 const attributes=Object.fromEntries(R.traits.map(([k],i)=>[k,pattern[i%pattern.length]]))
 return {uid,name:'Same name',birth_year:year,birth_day:105,identity:{relation:'first_team'},
  profile:{positions:{ST:15},attributes}}
}
test('profile strengths ignore CA, PA and overall level, including loan candidates',()=>{
 const a=striker(1,2000,[10,14,18]),b=striker(2,2001,[10,18,10])
 const c=striker(3,2010,[5,9,13]),d=striker(4,2011,[6,13,8])
 c.identity.relation='loan_out_candidate'
 const snapshot={year:2028,day_code:104,players:[a,b,c,d]}
 const pair=R.lookalikes(snapshot).pairs.find(p=>p.senior.uid===1)
 assert.equal(pair.strong,true)
 assert.equal(pair.junior.uid,3)
 assert.equal(pair.consistent,14)
 assert.equal(pair.junior.age,17)
 c.ca=50;c.pa=200;d.ca=190
 assert.deepEqual(R.lookalikes(snapshot).pairs.find(p=>p.senior.uid===1),pair)
 // The same April birthday falls one ordinal day later in leap year 2028.
 snapshot.day_code=105
 assert.equal(R.lookalikes(snapshot).pairs.find(p=>p.senior.uid===1).junior.age,17)
 snapshot.day_code=106
 assert.equal(R.lookalikes(snapshot).pairs.find(p=>p.senior.uid===1).junior.age,18)
})
test('ties, unknown birthdays, missing attributes, future arrivals and duplicate IDs',()=>{
 const a=striker(1,1999,[12,14]),b=striker(2,2008,[7,9]),c=striker(3,2009,[8,10])
 const s={management:{as_of:'2028-04-15'},players:[a,b,c]}
 assert.deepEqual(R.lookalikes(s).pairs,[])
 b.identity.relation='future_link_candidate'
 assert.equal(R.lookalikes(s).pairs[0].strong,false)
 delete c.profile.attributes.pace
 assert.equal(R.lookalikes(s),null)
 c.profile.attributes.pace=10
 c.birth_day=366
 assert.equal(R.lookalikes(s),null)
 c.birth_day=200
 s.players.push({...c})
 assert.equal(R.lookalikes(s),null)
 assert.equal(R.lookalikes({players:[a,c]}),null)
})
test('season standings count matched opponents only and convert the away score to our perspective',()=>{
 const f=fixture(7,'2026-08-10',[42],1)
 const old=fixture(1,'2025-10-10',[8],1)
 old.sides[0].score=2
 old.goals.push(...[44,86].map(minute=>({minute,side:0})))
 const missed=fixture(8,'2026-08-12',[11,22])
 const all=[f,missed,old]
 assert.deepEqual(R.seasonRace(all,[f,missed],7),{n:1,total:2,points:3,goals:0,conceded:-2})
 assert.match(R.race(all,f).note,/실점 2골 감소/)
 assert.equal(R.race(all,missed),null)
 old.competition_uid=null
 assert.equal(R.race(all,f),null)
})
test('two goals by the same duo in one minute share one scene and leave other goals in the score',()=>{
 const f=fixture(3,'2026-08-11',[12,12,12])
 f.goals[1].scorer_uid=1
 f.goals[1].path.assist_uid=2
 f.lineup[1].assists=2
 f.lineup[2].assists=0
 const report=R.duos([f])
 assert.equal(report.rows[0].count,2)
 assert.equal(report.rows[0].clips.length,1)
 assert.equal(report.rows[0].clips[0].links.length,2)
 assert.deepEqual(report.rows[0].clips[0].frame.score,[3,0])
 assert.equal(R.official({competition:'Friendly'}),false)
 assert.equal(R.official({competition:'테스트모니얼'}),false)
})
