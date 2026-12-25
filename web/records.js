'use strict'

// One immutable snapshot at a time. IDs are meaningful only within that snapshot.
const Records = ((A,S)=>{
 const id=v=>Number.isInteger(v)&&v>0&&v<0xffffffff
 const dateOK=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&
  Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d
 const validGame=f=>(f.us===0||f.us===1)&&dateOK(f.date)&&id(f.id)&&
  f.sides?.length===2&&f.sides.every(s=>id(s.id)&&Number.isInteger(s.score)&&s.score>=0)&&
  f.sides[0].id!==f.sides[1].id
 const minute=g=>g.minute+(g.added?'+'+g.added:'')+'′'
 const points=f=>[0,1,3][1+Math.sign(A.team(f).score-A.opponent(f).score)]
 const goals=f=>A.team(f).score
 const conceded=f=>A.opponent(f).score

 // Match last season's fixture by its two clubs in home/away order. Do not
 // substitute the last cup meeting or reverse fixture for a missing game.
 function previous(all,selected,start=7){
  if(!validGame(selected)||!id(selected.competition_uid))return null
  const year=S.yearOf(selected.date,start)
  const candidates=all.filter(g=>g.competition_uid===selected.competition_uid&&g.us===selected.us&&
   selected.sides.every((s,i)=>s.id===g.sides?.[i]?.id)&&dateOK(g.date))
  const prior=candidates.filter(g=>S.yearOf(g.date,start)===year-1)
  if(prior.length!==1||!validGame(prior[0])||candidates.filter(g=>S.yearOf(g.date,start)===year).length!==1)return null
  const old=prior[0]
  if(old.sides.some((s,i)=>id(s.club_uid)&&id(selected.sides[i].club_uid)&&s.club_uid!==selected.sides[i].club_uid))return null
  return old
 }

 function frames(f){
  if(!Array.isArray(f.goals))return null
  if(!f.goals.length)return f.sides.every(s=>s.score===0)?[]:null
  const rows=A.goalFrames(f)
  return rows.length?rows:null
 }
 function race(all,f,start=7){
  const old=previous(all,f,start)
  if(!old)return null
  const games=[f,old],events=new Map()
  for(const [i,g] of games.entries()){
   const steps=frames(g)
   if(!steps||steps.some(s=>s.minute>90))return null
   for(const step of steps){
    // Added time is part of the period it ends, not of the next period.
    const key=step.minute*100+step.added
    if(!events.has(key))events.set(key,{time:minute(step),changes:[]})
    events.get(key).changes.push({i,step})
   }
  }
  let scores=[[0,0],[0,0]],record=null
  const timeline=[{time:'시작',scores,labels:[]}]
  for(const k of [...events.keys()].sort((a,b)=>a-b)){
   const {time,changes}=events.get(k)
   scores=scores.slice()
   const labels=[]
   for(const {i,step} of changes){
    scores[i]=step.score
    const names=step.goals.map(g=>g.scorer||'선수 미확인').join(' · ')
    labels.push((i?'지난 시즌':'이번 시즌')+' · '+names)
    if(!i&&!record&&step.score[f.us]>goals(old)){
     const ours=step.goals.filter(g=>g.side===f.us)
     record={time,name:ours.length===1&&ours[0].kind!==1&&id(ours[0].scorer_uid)?ours[0].scorer:null}
    }
   }
   timeline.push({time,scores,labels,key:k})
  }
  timeline.push({time:'종료',scores,labels:[]})
  const diff=goals(f)-goals(old),def=conceded(f)-conceded(old)
  let note
  if(record)note=`${record.time}${record.name?' '+record.name:''} · 지난 시즌 최종 ${goals(old)}골 돌파`
  else if(diff)note=`지난 시즌 같은 대진보다 ${Math.abs(diff)}골 적게 득점`
  else if(def)note=`득점 동률 · 실점 ${Math.abs(def)}골 ${def>0?'증가':'감소'}`
  else if(goals(f)){
   const last=i=>timeline.find(t=>t.scores[i][f.us]===goals(f)).time
   note=`${goals(f)}골 도달 · 이번 ${last(0)}, 지난 시즌 ${last(1)}`
  }else note='두 시즌 모두 무득점'
  return {games,timeline,record,note,start}
 }

 // Scrubbing visits every regulation minute. Playback jumps to events.
 function clock(timeline){
  const steps=[timeline[0]]
  let next=1
  for(let m=1;m<=90;m++){
   if(timeline[next].key!==m*100){
    steps.push({time:m+'′',scores:steps.at(-1).scores,labels:[],skip:true})
   }
   while(timeline[next].key<(m+1)*100)steps.push(timeline[next++])
  }
  steps.push(timeline.at(-1))
  return steps
 }

 function seasonRace(all,list,start){
  const totals={n:0,total:list.length,points:0,goals:0,conceded:0}
  for(const f of list){
   const old=previous(all,f,start)
   if(!old)continue
   totals.n++
   totals.points+=points(f)-points(old)
   totals.goals+=goals(f)-goals(old)
   totals.conceded+=conceded(f)-conceded(old)
  }
  return totals
 }

 const official=f=>!/친선|기념 경기|테스트모니얼|friendly|testimonial/i.test(f.competition)
 function goalLinks(f){
  if(!validGame(f))return null
  const times=frames(f)
  if(!times||!Array.isArray(f.lineup))return null
  const players=new Map(),assists=new Map(),links=[]
  for(const p of f.lineup){
   if(!id(p.uid)||players.has(p.uid))return null
   players.set(p.uid,p)
  }
  for(const frame of times)for(const g of frame.goals){
   if(g.side!==f.us||g.kind===1)continue
   if(!g.path)return null
   const to=players.get(g.scorer_uid)
   if(!to?.played)return null
   if(g.path.assist_uid==null)continue
   const from=players.get(g.path.assist_uid)
   if(!from?.played||from===to)return null
   assists.set(from.uid,(assists.get(from.uid)||0)+1)
   links.push({from,to,frame,f})
  }
  return f.lineup.every(p=>p.assists===(assists.get(p.uid)||0))?links:null
 }

 // A link is one verified assist, not everyone who happened to play together.
 function duos(list){
  const pairs=new Map(),seen=new Set(),duplicates=new Set()
  for(const f of list){
   if(!validGame(f))continue
   const key=A.key(f)
   if(seen.has(key))duplicates.add(key)
   seen.add(key)
  }
  let n=0,total=0,missing=0,linked=0
  const club=list.find(validGame)
  for(const f of [...list].sort((a,b)=>a.date.localeCompare(b.date))){
   const goalsFor=A.team(f).score
   total+=goalsFor
   const links=validGame(f)&&A.team(f).id===A.team(club).id&&!duplicates.has(A.key(f))?goalLinks(f):null
   if(!links){missing+=goalsFor;continue}
   n++
   for(const link of links){
    const {from,to,frame}=link
    const [a,b]=from.uid<to.uid?[from,to]:[to,from]
    const key=a.uid+'/'+b.uid
    if(!pairs.has(key))pairs.set(key,{a,b,ab:0,ba:0,clips:[]})
    const pair=pairs.get(key)
    pair[from===a?'ab':'ba']++
    linked++
    if(pair.clips.at(-1)?.frame!==frame)pair.clips.push({f,frame,links:[]})
    pair.clips.at(-1).links.push(link)
   }
  }
  const rows=[...pairs.values()].map(p=>({...p,count:p.ab+p.ba}))
   .sort((p,q)=>q.count-p.count||p.a.uid-q.a.uid||p.b.uid-q.b.uid)
  return {rows,n,games:list.length,linked,missing,total}
 }

 function partners(rows,uid,given){
  const links=rows.filter(p=>p.a.uid===uid||p.b.uid===uid).map(p=>({
   other:p.a.uid===uid?p.b:p.a,
   count:(p.a.uid===uid)===given?p.ab:p.ba,pair:p
  })).filter(x=>x.count)
  const best=Math.max(0,...links.map(x=>x.count))
  return links.filter(x=>x.count===best)
 }

 // Up to six prominent pairs, positioned by the players' most frequent
 // starting lines in this selection. Slots are not tracking coordinates.
 function pitch(list,rows){
  const nodes=new Map(),edges=[]
  for(const [index,pair] of rows.entries()){
   if(edges.length===6)break
   if(nodes.size+Number(!nodes.has(pair.a.uid))+Number(!nodes.has(pair.b.uid))>8)continue
   for(const p of [pair.a,pair.b]){
    if(!nodes.has(p.uid))nodes.set(p.uid,{p,lines:[0,0,0]})
   }
   edges.push({index,from:nodes.get(pair.a.uid),to:nodes.get(pair.b.uid),count:pair.count})
  }
  for(const f of list)for(const p of f.lineup||[]){
   const node=nodes.get(p.uid)
   if(!node||!p.started||!p.starting_role)continue
   const row=/^ST/.test(p.starting_role)?0:/^(GK|D[CLR]|WB)/.test(p.starting_role)?2:1
   node.lines[row]++
  }
  const bands=[[],[],[]]
  for(const node of nodes.values()){
   const max=Math.max(...node.lines)
   bands[max?node.lines.indexOf(max):1].push(node)
  }
  const lines=bands.flatMap(group=>group.length>4?[group.slice(0,4),group.slice(4)]:group.length?[group]:[])
  lines.forEach((line,i)=>line.forEach((node,j)=>{
   node.x=(j+.5)*100/line.length
   node.y=(i+.5)*100/lines.length
  }))
  return {nodes:[...nodes.values()],edges,lines:lines.length}
 }

 const traits=[
  ['acceleration','가속도'],['pace','주력'],['agility','민첩성'],['jumping_reach','점프 거리'],
  ['strength','몸싸움'],['heading','헤더'],['finishing','골 결정력'],['composure','침착성'],
  ['dribbling','드리블'],['first_touch','퍼스트 터치'],['passing','패스'],
  ['off_the_ball','공이 없을 때 움직임'],['anticipation','예측력'],['decisions','판단력']
 ]
 function dayOfYear(year,day){
  if(!Number.isInteger(year)||year<1900||year>2500||!Number.isInteger(day)||day<1||day>366)return null
  const date=new Date(Date.UTC(year,0,day))
  return date.getUTCFullYear()===year?date.toISOString().slice(0,10):null
 }
 function ageAt(p,date){
  const birth=dayOfYear(p.birth_year,p.birth_day)
  if(!birth||birth>date)return null
  return Number(date.slice(0,4))-p.birth_year-Number(date.slice(5)<birth.slice(5))
 }
 // Rank by variance of the difference vector. n² × variance is integral,
 // so ties stay exact even for players with different average ability.
 function distance(a,b,omit){
  let sum=0,squares=0,n=0
  for(let i=0;i<traits.length;i++){
   if(i===omit)continue
   const diff=a.values[i]-b.values[i]
   n++;sum+=diff;squares+=diff*diff
  }
  return n*squares-sum*sum
 }
 function nearest(p,others,omit){
  let min=Infinity,match=null
  for(const other of others){
   const d=distance(p,other,omit)
   if(d<min){match=other;min=d}
   else if(d===min)match=null
  }
  return match
 }
 function lookalikes(snapshot){
  const date=snapshot?.management?.as_of??dayOfYear(snapshot?.year,snapshot?.day_code)
  if(!dateOK(date))return null
  const seniors=[],youth=[],counts=new Map()
  for(const p of snapshot.players||[])counts.set(p.uid,(counts.get(p.uid)||0)+1)
  for(const p of snapshot.players||[]){
   const relation=p.identity?.relation
   const st=p.profile?.positions?.ST
   if(!id(p.uid)||counts.get(p.uid)!==1||!Number.isInteger(st)||st<15||st>20||
      !['first_team','loan_out_candidate','other_squad_candidate'].includes(relation))continue
   const age=ageAt(p,date)
   if(age==null||age<1)continue
   const values=traits.map(([key])=>p.profile.attributes?.[key])
   if(!values.every(n=>Number.isInteger(n)&&n>0&&n<=20))continue
   const player={uid:p.uid,name:p.name,age,relation,values}
   if(age<=20)youth.push(player)
   else if(age>=22&&relation==='first_team')seniors.push(player)
  }
  if(!seniors.length||!youth.length)return null
  const pairs=[]
  for(const senior of seniors){
   const junior=nearest(senior,youth)
   if(!junior)continue
   const reverse=nearest(junior,seniors)===senior
   const consistent=traits.filter((_,i)=>nearest(senior,youth,i)===junior).length
   const strong=reverse&&consistent>=12&&youth.length>1&&seniors.length>1
   pairs.push({senior,junior,consistent,reverse,strong})
  }
  pairs.sort((a,b)=>Number(b.strong)-Number(a.strong)||b.consistent-a.consistent||a.senior.uid-b.senior.uid)
  return {date,pairs,seniors:seniors.length,youth:youth.length}
 }
 return {race,clock,seasonRace,official,duos,partners,pitch,lookalikes,traits}
})(typeof module==='undefined'?MatchAnalysis:require('./analysis.js'),
   typeof module==='undefined'?SeasonAnalysis:require('./season.js'))
if(typeof module!=='undefined')module.exports=Records
