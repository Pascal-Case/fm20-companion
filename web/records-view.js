'use strict'

const RecordsView=(()=>{
 // A replay owns the original fixture objects even if the collector refreshes
 // the dashboard underneath the dialog.
 function dialog(button,title,body){
  GoalReplay.close(false)
  const box=document.createElement('dialog')
  box.className='rc-dialog'
  box.setAttribute('aria-labelledby','rc-title')
  box.innerHTML=`<div class="rc-top"><h2 id="rc-title">${esc(title)}</h2>
   <button type="button" class="rc-close" aria-label="닫기 (Esc)">닫기</button></div>${body}`
  document.body.append(box)
  box.querySelector('.rc-close').onclick=()=>box.close()
  box.onclose=()=>{
   box.remove()
   const target=button.isConnected?button:$(button.id)
   focusControl(target||$('profileName')||$('latest')||$('checkSource'))
  }
  box.showModal()
  return box
 }

 function replay(button,title,body,steps,paint,matchClock=false){
  const box=dialog(button,title,body+`<div class="rc-transport">
   <button class="rc-toggle"></button>
   <input type="range" aria-label="장면 선택" min="0" max="${steps.length-1}" step="1" value="0">
   <output></output></div>`)
  const seek=box.querySelector('input'),toggle=box.querySelector('.rc-toggle')
  const motion=matchMedia('(prefers-reduced-motion:reduce)')
  const last=steps.length-1
  if(matchClock)seek.setAttribute('aria-label','공통 경기 시계')
  let index=matchClock?last:0,timer
  function next(){
   let i=index+1
   while(i<last&&steps[i].skip)i++
   return i
  }
  function show(i,play=false){
   clearTimeout(timer)
   index=i
   seek.value=i
   const label=paint(box,steps[i],i)
   seek.setAttribute('aria-valuetext',label)
   box.querySelector('output').textContent=matchClock?steps[i].time:(i+1)+' / '+steps.length
   const running=play&&!document.hidden&&i<last&&!motion.matches
   toggle.textContent=motion.matches?(i===last?'처음으로':'다음 장면'):
    running?'일시정지':i===last?'전체 재생':i?'이어 재생':'재생'
   timer=running?setTimeout(()=>show(next(),true),1450):null
  }
  const pause=()=>show(index)
  const visibility=()=>{if(document.hidden)pause()}
  seek.oninput=()=>show(seek.valueAsNumber)
  seek.onpointerdown=pause
  toggle.onclick=()=>motion.matches?show(index===last?0:next()):show(index===last?0:index,timer===null)
  document.addEventListener('visibilitychange',visibility)
  motion.addEventListener('change',pause)
  box.addEventListener('close',()=>{
   clearTimeout(timer)
   document.removeEventListener('visibilitychange',visibility)
   motion.removeEventListener('change',pause)
  })
  show(index)
  if(steps.length===1)box.querySelector('.rc-transport').hidden=true
 }

 const result=g=>g.sides.map(s=>s.score).join('–')
 function ghost(button,{games:[f,old],timeline,note,start,record}){
  const label=g=>SeasonAnalysis.yearLabel(SeasonAnalysis.yearOf(g.date,start),start)
  const max=Math.max(1,team(f).score,team(old).score)
  const lanes=[f,old].map((g,i)=>`<div class="rc-lane">
    <span>${label(g)}<small>${i?'지난 시즌':'이번 시즌'}</small></span>
    <div class="rc-track"><i></i></div><strong></strong></div>`).join('')
  const starters=g=>g.lineup?.filter(p=>p.started).map(p=>p.uid)||[]
  const [a,b]=[f,old].map(starters)
  const shared=[a,b].every(ids=>ids.length===11&&ids.every(n=>n>0&&n<0xffffffff)&&new Set(ids).size===11)?
   ` · 공통 선발 ${a.filter(n=>b.includes(n)).length}명`:''
  const stat=g=>[g.shots,g.on_target].every(Number.isInteger)?`슈팅 ${g.shots} · 유효 ${g.on_target}`:''
  const body=`<p class="rc-note">${esc(f.sides[0].name)} vs ${esc(f.sides[1].name)} · 내 팀 ${versus(f)}${shared}</p>
    <div class="rc-race">${lanes}<small>막대는 ${esc(team(f).name)} 득점 · 점수는 홈 팀부터 표시</small></div>
    <div class="rc-event" role="status"><b></b><span></span></div>
    <div class="rc-final">${[f,old].map(g=>`<span>${fmtDate(g.date)}　<b>${result(g)}</b>　${stat(team(g))}</span>`).join('')}</div>`
  replay(button,'고스트 매치',body,Records.clock(timeline),(box,step)=>{
   box.querySelectorAll('.rc-lane').forEach((row,i)=>{
    row.querySelector('strong').textContent=step.scores[i].join('–')
    row.querySelector('i').style.width=100*step.scores[i][f.us]/max+'%'
   })
   box.querySelector('.rc-event b').textContent=step.time
   const gap=step.scores[0][f.us]-step.scores[1][f.us]
   const pace=gap?'지난 시즌 같은 시각보다 '+Math.abs(gap)+'골 '+(gap>0?'앞섬':'뒤짐'):'지난 시즌 같은 시각과 득점 동률'
   const summary=step.time==='시작'?'두 경기 킥오프':step.time==='종료'?note:pace
   const caption=step.time===record?.time?[...step.labels,'지난 시즌 최종 '+team(old).score+'골 돌파',pace].join(' · '):[...step.labels,summary].join(' / ')
   box.querySelector('.rc-event span').textContent=caption
   return step.time+' '+caption
  },true)
 }
 function match(root,all,f,start){
  if(competitionLabel(f.competition).tone!=='premier')return
  const race=Records.race(all,f,start)
  if(!race)return
  const button=document.createElement('button')
  button.id='rc-ghost'
  button.className='rc-strip'
  button.setAttribute('aria-haspopup','dialog')
  button.innerHTML=`<b>고스트 매치</b><span>${esc(race.note)}</span><small>두 경기 비교 ›</small>`
  button.onclick=()=>ghost(button,race)
  root.querySelector('.board').after(button)
 }
 function season(panel,all,list,state){
  if(!panel)return
  if(!offline)duos(panel,list,state)
  if(state.year!=='all'&&competitionLabel(state.league).tone==='premier'){
   const t=Records.seasonRace(all,list,state.start)
   panel.insertAdjacentHTML('beforeend',`<div class="rc-season"><b>고스트 시즌</b>
    <span>지난 시즌 동일 대진 · ${t.total}경기 중 ${t.n}경기 비교</span>
    ${t.n?`<strong>승점 ${signed(t.points)}　득점 ${signed(t.goals)}　실점 ${signed(t.conceded)}</strong>`:'<span>같은 장소의 지난 시즌 기록이 없습니다.</span>'}</div>`)
  }
 }

 function duoReplay(button,pair){
  const {a,b,ab,ba,clips}=pair
  const title=`골든 듀오 · ${pair.count}골`
  const body=`<p class="rc-note">${esc(a.name)} → ${esc(b.name)} ${ab}골　·　반대 방향 ${ba}골</p>
   <div class="rc-film"><small></small><div class="rc-board"><span></span><strong></strong><span></span></div></div>
   <div class="rc-event" role="status"><b></b><span></span></div>
   <p class="rc-note rc-same"></p>`
  replay(button,title,body,clips,(box,{f,frame,links})=>{
   box.querySelector('.rc-film small').textContent=f.date+' · '+f.competition+' · 내 팀 '+versus(f)
   box.querySelectorAll('.rc-board span').forEach((el,i)=>el.textContent=f.sides[i].name)
   box.querySelector('.rc-board strong').textContent=frame.score.join('–')
   const time=frame.minute+(frame.added?'+'+frame.added:'')+'′'
   const names=links.map(l=>l.from.name+' → '+l.to.name).join(' / ')
   const rest=frame.goals.length-links.length
   box.querySelector('.rc-event b').textContent=time
   box.querySelector('.rc-event span').textContent=names
   box.querySelector('.rc-same').textContent=`최종 ${result(f)} · 득점 당시 점수에는 다른 골도 포함됩니다.${rest?' 같은 시각 다른 득점 '+rest+'골.':''}`
   return f.date+' '+time+' '+names
  })
 }

 function connectionMap(list,rows){
  const {nodes,edges,lines}=Records.pitch(list,rows)
  const paths=edges.map(({index,from:a,to:b,count})=>{
   const bend=a.y===b.y?(a.y<50?12:-12):0
   const d=`M${a.x} ${a.y} Q${(a.x+b.x)/2} ${(a.y+b.y)/2+bend} ${b.x} ${b.y}`
   return `<path data-wire="${index}" d="${d}" vector-effect="non-scaling-stroke" stroke-width="${1+7*count/rows[0].count}"/>`
  }).join('')
  const nodesHTML=nodes.map(({x,y,p})=>`<div class="rc-node" style="left:${x}%;top:${y}%">
    <b>${esc(p.name?.split(' ').at(-1)||p.uid)}</b></div>`).join('')
  return `<div><div class="rc-pitch" aria-hidden="true" style="--rows:${Math.max(2,lines)}">
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" fill="none">
     <path d="M30 0v12h40V0M0 50h100M30 100V88h40v12" stroke="var(--edge)" stroke-width=".5"/>
     ${paths}</svg>${nodesHTML}</div>
    <small>주요 조합 ${edges.length}쌍 · 선발 위치를 단순화한 배치입니다. 선이 굵을수록 서로 도운 골이 많습니다.</small></div>`
 }
 function duos(panel,list,state){
  const container=document.createElement('section')
  container.className='rc-duos'
  const mixed=!state.league&&list.some(f=>!Records.official(f))
  container.innerHTML=`<div class="rc-top"><h3>골든 듀오</h3>${mixed?'<label><input type="checkbox" checked> 공식전만</label>':''}</div>
   <div class="rc-content"></div>`
  panel.after(container)
  const filter=container.querySelector('input')
  const box=container.querySelector('.rc-content')
  function show(){
   const current=filter?.checked?list.filter(Records.official):list
   const {rows,n,games,linked,missing,total}=Records.duos(current)
   const stats=`${games}경기 중 ${n}경기 확인 · 팀 ${total}골 중 도움 연결 ${linked}골 · 도움 연결 없음 ${total-linked-missing}골 · 판독 보류 ${missing}골`
   if(!rows.length){
    if(!mixed){container.remove();return}
    box.innerHTML=`<p class="rc-note">이 조건에서 확인된 득점 조합이 없습니다. ${stats}</p>`
    return
   }
   const both=rows.filter(p=>p.count===rows[0].count)
   const most=Math.max(...rows.map(p=>Math.max(p.ab,p.ba)))
   const top=rows.flatMap(p=>[[p.a,p.b,p.ab],[p.b,p.a,p.ba]]).filter(([,,n])=>n===most)
   const record=top.length>2?'공동 '+top.length+'개 조합':top.map(([a,b])=>esc(a.name)+' → '+esc(b.name)).join(' · ')
   const leaders=both.length>2?both.length+'개 조합':both.map(p=>esc(p.a.name)+' ↔ '+esc(p.b.name)).join(' · ')
   const pairs=rows.map((p,i)=>`<button id="rc-pair-${i}" aria-haspopup="dialog">
    <span>${esc(p.a.name)} <em>↔</em> ${esc(p.b.name)}
    <small>왼쪽 → 오른쪽 ${p.ab}골　·　오른쪽 → 왼쪽 ${p.ba}골</small></span>
    <b>${p.count}골 ▷</b></button>`).join('')
   box.innerHTML=`<div class="rc-best">${both.length>1?'공동 ':''}최다 ${rows[0].count}골　${leaders}</div>
    <div class="rc-note">한 방향 최다 ${most}골　${record}</div>
    <div class="rc-grid">${connectionMap(current,rows)}<div class="rc-list" aria-label="조합별 득점 재생">${pairs}</div></div>
    <small>${stats} · 조합을 선택하면 득점 장면이 열립니다.</small>`
   const wires=box.querySelectorAll('[data-wire]')
   const highlight=i=>wires.forEach(el=>el.classList.toggle('rc-hot',i===Number(el.dataset.wire)))
   box.querySelectorAll('button').forEach((button,i)=>{
    button.onclick=()=>duoReplay(button,rows[i])
    button.onfocus=button.onmouseenter=()=>highlight(i)
    button.onblur=button.onmouseleave=()=>highlight(-1)
   })
  }
  if(filter){
   filter.checked=state.officialDuos??true
   filter.onchange=()=>{state.officialDuos=filter.checked;show()}
  }
  show()
 }
 function player(panel,p,history,start){
  if(offline||!p.uid)return
  styleEntry(panel,p)
  if(history.length){
   const year=SeasonAnalysis.yearOf(history[0].date,start)
   const list=history.filter(f=>SeasonAnalysis.yearOf(f.date,start)===year)
   const data=Records.duos(list)
   const items=[false,true].flatMap(given=>Records.partners(data.rows,p.uid,given).map(x=>({...x,given})))
   if(items.length){
    const block=document.createElement('section')
    block.className='rc-partners'
    block.innerHTML=`<h3>골든 듀오 <small>${SeasonAnalysis.yearLabel(year,start)} · 선택 경기까지</small></h3>
     ${items.map(({other,count,given},i)=>`<button id="rc-partner-${i}" aria-haspopup="dialog">
       <span>${given?'내가 도운 골':'도움받은 골'} · ${esc(other.name)}</span><b>${count}골 ▷</b></button>`).join('')}
     <small>현재 조건 ${list.length}경기 중 ${data.n}경기 확인 · 두 선수의 골 모아보기</small>`
    block.querySelectorAll('button').forEach((b,i)=>b.onclick=()=>duoReplay(b,items[i].pair))
    panel.querySelector('.profile').append(block)
    const totals=panel.querySelector('.totals')
    if(totals)totals.after(block)
   }
  }
 }

 const cache=new WeakMap()
 function profiles(snapshot){
  if(offline||!snapshot)return null
  if(!cache.has(snapshot))cache.set(snapshot,Records.lookalikes(snapshot))
  return cache.get(snapshot)
 }
 const relation={first_team:'1군',loan_out_candidate:'임대 중 추정',other_squad_candidate:'산하 선수단 후보'}
 function compareStyle(button,data,index){
  const {pairs,date,seniors,youth}=data
  const options=pairs.map(({senior,strong},i)=>`<option value="${i}" ${i===index?'selected':''}>
    ${esc(senior.name)} · ${senior.age}세${strong?' · 서로 닮음':''}</option>`).join('')
  const box=dialog(button,'닮은꼴 유망주',`<p class="rc-note">${fmtDate(date)} · ST 숙련도 15 이상 · 22세 이상 1군 ${seniors}명과 20세 이하 ${youth}명 비교</p>
   <label class="rc-choose">비교 기준 <select>${options}</select></label>
   <div class="rc-style"></div>
   <p class="rc-note">각 선수의 14개 능력치 평균을 뺀 뒤 상대적인 강약을 비교합니다. 현재·잠재 기량과 히든 능력치는 사용하지 않으며 미래 성장을 예측하지 않습니다. 동률인 선수는 단독 후보에서 제외합니다.</p>`)
  const select=box.querySelector('select')
  function update(){
   const {senior:a,junior:b,consistent,strong,reverse}=pairs[Number(select.value)]
   const info=p=>`<div>${face(p)}<strong>${esc(p.name)}</strong><small>${p.age}세 · ${relation[p.relation]}</small></div>`
   const rows=Records.traits.map(([,label],i)=>{
    const x=a.values[i],y=b.values[i]
    return `<div class="rc-attr"><span><i style="width:${x*5}%"></i></span><b>${x}</b>
     <span>${label}</span><b>${y}</b><span><i style="width:${y*5}%"></i></span></div>`
   }).join('')
   box.querySelector('.rc-style').innerHTML=`<div class="rc-names">${info(a)}${info(b)}</div>
    <div class="rc-stability"><b>${strong?'서로 가장 닮은 조합':reverse?'서로 가까운 후보':'비교 후보'}</b>
    <span>한 항목씩 제외해도 14회 중 ${consistent}회 같은 후보</span></div>${rows}`
  }
  select.onchange=update
  update()
 }
 function squadButton(button,snapshot){
  if(!button)return
  const data=profiles(snapshot)
  button.hidden=!data?.pairs.length
  button.onclick=button.hidden?null:()=>compareStyle(button,data,0)
 }
 function styleEntry(panel,p){
  const data=profiles(save)
  if(!data)return
  const index=data.pairs.findIndex(x=>x.strong&&(x.senior.uid===p.uid||x.junior.uid===p.uid))
  if(index<0)return
  const {senior,junior}=data.pairs[index]
  const other=p.uid===senior.uid?junior:senior
  const differences=Records.traits.map(([,label],i)=>({label,a:senior.values[i],b:junior.values[i]}))
   .sort((x,y)=>Math.abs(x.a-x.b)-Math.abs(y.a-y.b))
  const entry=document.createElement('button')
  entry.id='rc-style-entry'
  entry.setAttribute('aria-haspopup','dialog')
  const item=x=>esc(x.label)+' '+(other===junior?x.a+' / '+x.b:x.b+' / '+x.a)
  entry.innerHTML=`<b>${other===junior?'닮은꼴 유망주':'닮은꼴 선배'} ›</b>
   <strong>${esc(other.name)} · ${other.age}세</strong>
   <small>${relation[other.relation]} · 저장 시점</small>
   <span>${item(differences[0])}　·　${item(differences.at(-1))}</span>`
  entry.onclick=()=>compareStyle(entry,data,index)
  panel.querySelector('.bio').after(entry)
 }
 return {match,season,player,squadButton}
})()
