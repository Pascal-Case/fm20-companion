'use strict'
const $ = id => document.getElementById(id)
const esc = value => String(value??'—').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const ts = t => t ? new Date(t).toLocaleString('sv-SE').slice(0,19) : '—'
const ratio = (a,b) => a==null || !b ? null : Math.round(100*a/b)
const pct = x => x==null ? '—' : x+'%'
const num = x => x??'—'
const signed = x => x==null?'—':x>0?'+'+x:String(x)
const delta = x => `<strong class="${x>0?'gain':x<0?'loss':'neutral'}">${signed(x)}</strong>`
const sum = (arr,f) => arr.reduce((s,x)=>s+f(x),0)
const fmtDate = d => esc(d).replaceAll('-','.')
const team = f => f.sides[f.us]
const opponent = f => f.sides[1-f.us]
const versus = f => f.us ? '원정' : '홈'
const verdict = f => team(f).score>opponent(f).score?'승':team(f).score===opponent(f).score?'무':'패'
const outcome = f => `<span class="verdict" data-v="${verdict(f)}">${verdict(f)}</span>`
const empty = s => `<div class="empty">${esc(s)}</div>`
const searchIcon = '<svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="8" cy="8" r="6"/><path d="m12.6 12.6 5 5"/></svg>'
const ball = '<svg width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.25"><circle cx="10" cy="10" r="8.6"/><path fill="currentColor" d="m10 6 4 3-1.6 4.4H7.6L6 9Z"/><path d="M10 1v5M2 7l4 2m8 0 4-2M5 17l3-4m7 4-3-4"/></svg>'
const iconShirt = side => `<svg class="kit c${side}" role="presentation" viewBox="0 0 72 72">
 <path fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linejoin="round" d="M25 7 14 10 2 26l11 9 6-6v35h34V29l6 6 11-9-12-16-11-3q-11 8-22 0Z"/>
 <path fill="none" stroke="white" stroke-opacity=".95" stroke-width="3" d="M25 7q11 17 22 0M4 24l11 9m42 0 11-9M19 59h34"/>
 <path fill="white" fill-opacity=".13" d="M22 13 32 19V57H22ZM39 19l11-6v44H39Z"/>
 <path fill="white" d="M41 24h6v4l-3 3-3-3Z"/>
</svg>`
let squad=null, save=null, games=[], roster=[], statusData=null, trends={}, offline=false
let page='match', detail='numbers', fixtureId=null, league='', focusPlayer='', query='', group='', order='ca', ascending=false
const selected = () => games.find(g=>g.id===fixtureId)
const available = () => games.filter(g=>!league||g.competition===league)
function appearance(g,id){return g.lineup.find(p=>p.uid===id)}
function refreshPlayers(){
 const byName=new Map((save?.players||[]).map(p=>[p.name,p]))
 roster=(squad?.players||[]).map((html,index)=>{
   const p=byName.get(html['이름']), uid=p?.uid
   const entries=uid==null?[]:games.flatMap(g=>{
      const a=appearance(g,uid)
      return a?[{a,g}]:[]
   })
   const named=games.slice(0,10).flatMap(g=>g.lineup.filter(a=>a.uid===uid))
   const recent=named.filter(p=>p.played)
   const ca=p?.ca, pa=p?.pa
   const valid=uid!=null && named.length>0
   return {html,index,uid,entries,ca,pa,name:html['이름'],position:html['포지션'],
    change:p?.previous_ca!=null?ca-p.previous_ca:null,
    base:ca!=null&&/^\d+$/.test(html['현재 기량'])?ca-Number(html['현재 기량']):null,
    growth:pa!=null?pa-ca:null, starts:valid?recent.filter(a=>a.started).length:null,
    subs:valid?recent.filter(a=>!a.started).length:null, goals:valid?sum(recent,a=>a.goals):null,
    assists:valid?sum(recent,a=>a.assists):null, condition:entries[0]?.a.condition}
 })
}
function receive(v){
 if(v.static)offline=true
 if('squad' in v){
  const before=games[0]?.id
  squad=v.squad; save=v.save; games=save?.history?.matches||[]; trends=v.trends||{}
  document.title=`FM20 Companion · ${save?.history?games.length+'경기':'경기 분석 대기'} · ${squad?.players?.length??0}명`
  if(!games.some(f=>f.competition===league))league=''
  if(!selected()||fixtureId===before)fixtureId=available()[0]?.id??null
  refreshPlayers()
  if(!roster.some(p=>p.name===focusPlayer))focusPlayer=roster.find(p=>p.uid)?.name||roster[0]?.name
  render()
 }else if(v.trends){
  trends=v.trends
  if(page==='players')infoPlayer()
 }else{
  statusData=v
  if(page==='live'||page==='source')render()
 }
 status()
}
function status(){
 const r=statusData,s=r?.sources
 const alive=r?.state==='collecting'&&Date.now()<r.expires_unix_ms
 const stale=r?.state==='collecting'&&!alive
 $('connection').classList.toggle('online',!!alive)
 $('status').textContent=offline?'저장본 보기':alive?'FM 연결됨':stale?'갱신 중단':({waiting:'FM 실행 대기',paused:'최소화',error:'화면 확인 필요',stopped:'수집 종료'})[r?.state]||'연결 준비 중'
 $('source').textContent=`${s?.save_status||'저장 기준'}   ${ts(save?.file_modified_unix_ms)}   ·   ${save?.players?.length??0}명 연결   ·   ${save?.history?games.length+'경기':'경기 분석 대기'}`
 $('timing').textContent=offline?'오프라인 분석':`화면 확인   ${ts(r?.last_success_unix_ms)}`
 const warnings=[s?.html_warning,r?.history_error,save?.history?.warning, stale?'화면 갱신이 끊겼습니다. 마지막 관측값을 표시합니다.':'',s?.save_status?.includes('보류')?s.save_status:null].filter(Boolean)
 $('warning').hidden=!warnings.length
 $('warning').textContent=warnings.join('   ·   ')
}
function render(){
 document.querySelectorAll('[data-page]').forEach(b=>b.setAttribute('aria-current',b.dataset.page===page?'page':'false'))
 $('page').className=page
 if(page==='match')matches()
 if(page==='players')players()
 if(page==='live')live()
 if(page==='source')sources()
}
function matches(){
 const list=available()
 const competitions=[...new Set(games.map(f=>f.competition))]
 $('page').innerHTML=`<aside class="games"><div class="tools">
 <h1>경기 기록 <span>${save?.history?list.length:'확인 중'}</span></h1>
 <select id="league" aria-label="대회 선택"><option value="">모든 대회</option>${competitions.map(c=>`<option ${c===league?'selected':''}>${esc(c)}</option>`).join('')}</select></div>
 <div class="game-list" id="gameList">${list.map(f=>`<button class="game" data-match="${f.id}" aria-pressed="${fixtureId===f.id}">
 ${outcome(f)}<span class="opp"><b>${esc(opponent(f).name)}</b><small>${fmtDate(f.date)} · ${versus(f)}</small></span>
 <span class="result" title="우리 팀 득점 – 실점">${team(f).score} <span>–</span> ${opponent(f).score}</span></button>`).join('')||empty('경기 기록 대기 중')}</div></aside>
 <section id="detail"></section>`
 matchDetail()
 $('gameList').querySelector('[aria-pressed=true]')?.scrollIntoView({block:'nearest'})
}
function matchDetail(){
 const f=selected()
 if(!f){
  $('detail').innerHTML=empty(!squad?'선수단 HTML을 기다리고 있습니다. 상단 상태에서 설정을 확인하세요.':save?.history?.warning||'세이브를 분석하면 이곳에 지난 경기와 주요 지표가 표시됩니다.')
  return
 }
 const crest=(x,i)=>`<div class="club">${iconShirt(i)}<h2>${esc(x.name)}</h2><small>${i?'원정':'홈'}${f.us===i?' · 내 팀':''}</small></div>`
 const strikes=[0,1].map(side=>{
  const go=new Map()
  for(const g of f.goals.filter(g=>g.side===side)){
    const who=g.scorer||'선수 미확인'
    if(!go.has(who))go.set(who,[])
    go.get(who).push(`${g.minute}${g.added?'+'+g.added:''}′`)
  }
  return `<div>${[...go].map(([p,t])=>`<span>${ball}${esc(p)} <b>${t.join(', ')}</b></span>`).join('')}</div>`
 })
 $('detail').innerHTML=`<div class="board">
 <div class="pitch"><svg preserveAspectRatio="xMidYMid slice" viewBox="0 0 920 300" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M460 -5v310M-1 22H132v256H0M921 22H788v256h133M0 72h54v156H0M920 72h-54v156h54M132 98a65 65 0 0 1 0 104M788 98a65 65 0 0 0 0 104"/><circle cx="460" cy="150" r="88"/><circle cx="460" cy="150" r="3" fill="currentColor"/></svg></div>
 <div class="fixture">${esc(f.competition)}<span>${fmtDate(f.date)}</span></div>
 <div class="scores">${crest(f.sides[0],0)}<div class="final"><div>${f.sides[0].score}<em>–</em>${f.sides[1].score}</div><small>경기 종료</small></div>${crest(f.sides[1],1)}</div>
 ${f.goals.length?`<div class="scorers">${strikes.join('')}</div>`:''}</div>
 <div class="tabs">${[['numbers','주요 지표'],['lineup','선수 기록'],['form','최근 10경기']].map(([id,label])=>`<button data-detail="${id}" aria-pressed="${detail===id}">${label}</button>`).join('')}</div>
 <div id="sheet"></div>`
 if(detail==='numbers')numbers(f)
 if(detail==='lineup')lineup(f)
 if(detail==='form')form(f)
}
function compare(label,a,b,percentage=false){
 const valid=a!=null && b!=null
 const val=x=>percentage?pct(x):num(x)
 const width=x=>valid && (a+b)>0?100*x/(a+b):0
 return `<div class="meter"><strong>${val(a)}</strong><div><i style="width:${width(a)}%"></i></div>
 <span>${label}</span><div><i style="width:${width(b)}%"></i></div><strong>${val(b)}</strong></div>`
}
function numbers(f){
 const [h,a]=f.sides
 const all=available(),i=all.indexOf(f)
 const prior=all.slice(i+1,i+11),us=team(f)
 const average=prior.length?sum(prior,x=>team(x).shots)/prior.length:null
 const change=average==null?null:us.shots-average
 const context=average==null?'':`<p class="comparison"><b>${esc(us.name)}</b> · 이번 경기 슈팅 ${us.shots}회, 이전 ${prior.length}경기 평균 ${average.toFixed(1)}회 (${change>0?'+':''}${change.toFixed(1)}회) · 득점 / 슈팅 ${pct(ratio(us.score,us.shots))}</p>`
 const stats=[['슈팅',x=>x.shots],['유효 슈팅',x=>x.on_target],['유효 슈팅률',x=>ratio(x.on_target,x.shots),true],['패스 시도',x=>x.passes],['패스 성공',x=>x.completed],['패스 성공률',x=>ratio(x.completed,x.passes),true]]
 $('sheet').innerHTML=`<div class="vs"><span>${esc(h.name)}</span><span>${esc(a.name)}</span></div>
 ${stats.map(([name,fn,p])=>compare(name,fn(h),fn(a),p)).join('')}
 ${context}<div class="footnote"><span>저장된 전술</span> ${esc(f.tactics[0]||'미확인')}<small>경기 중 변경 시점 미확인</small></div>`
}
function personLink(p){
 const x=roster.find(r=>r.uid===p.uid)
 return x?`<button data-player="${x.index}">${esc(p.name)}</button>`:esc(p.name)
}
function lineup(f){
 $('sheet').innerHTML=`<div class="scroll"><table><thead><tr><th>${esc(team(f).name)}</th><th>출전</th><th>골</th><th>도움</th><th>슈팅</th><th>유효</th><th>패스 성공률</th><th>체/경</th></tr></thead>
 <tbody>${f.lineup.map(p=>`<tr><td>${personLink(p)}</td><td>${p.started?'선발':p.played?'교체':'미출전'}</td>${[p.goals,p.assists,p.shots,p.on_target,pct(ratio(p.completed,p.passes))].map(v=>`<td>${p.played?v:'—'}</td>`).join('')}<td>${pct(p.condition)}</td></tr>`).join('')}</tbody></table></div>
 <p class="muted">체/경은 해당 경기 기록에 남은 수치입니다. 선수 이름을 누르면 선수단에서 최근 기록을 볼 수 있습니다.</p>`
}
function form(f){
 const arr=available(),list=arr.slice(arr.indexOf(f),arr.indexOf(f)+10)
 const n=list.length, wins=s=>list.filter(x=>verdict(x)===s).length
 const valid=list.filter(x=>team(x).on_target!=null)
 const avg=(set,k)=>set.length?(sum(set,g=>team(g)[k])/set.length).toFixed(1):'—'
 const max=Math.max(1,...list.map(x=>team(x).shots))
 $('sheet').innerHTML=`<div class="trend"><h3>${wins('승')}승 ${wins('무')}무 ${wins('패')}패 <span>${sum(list,x=>team(x).score)}득점 · ${sum(list,x=>opponent(x).score)}실점</span></h3>
 <p>선택 경기까지 ${n}경기 · 평균 슈팅 ${avg(list,'shots')}회 · 유효 슈팅 ${avg(valid,'on_target')}회 (${valid.length}경기 확인)</p></div>
 <div class="legend">슈팅 <i></i> 유효 슈팅 <i></i></div>
 ${list.map(x=>`<button data-match="${x.id}" class="recent">${outcome(x)}<span>${fmtDate(x.date).slice(5)} </span><b>${esc(opponent(x).name)}</b><strong>${team(x).score} – ${opponent(x).score}</strong><div><i style="width:${team(x).shots/max*100}%"></i><i style="width:${(team(x).on_target??0)/max*100}%"></i></div><span>${team(x).shots} / ${num(team(x).on_target)}</span></button>`).join('')}`
}
const columns=[['name','선수'],['position','포지션'],['ca','CA'],['change','직전 대비'],['pa','PA'],['starts','선발'],['subs','교체'],['goals','골'],['assists','도움']]
function players(){
 $('page').innerHTML=`<section class="roster"><div class="toolbar"><h1>선수단 <span id="count"></span></h1>
 <label class="search">${searchIcon}<input id="query" value="${esc(query)}" type="search" placeholder="선수 이름 검색" aria-label="선수 이름 검색"></label>
 <select id="group" aria-label="선수 필터">${[['','전체 선수'],['team','주요 팀'],['changed','기량 변동'],['played','최근 출전'],['prospect','21세 이하']].map(([k,t])=>`<option value="${k}" ${group===k?'selected':''}>${t}</option>`).join('')}</select></div>
 <p class="hint">CA·PA는 저장 기준입니다. 선발·교체·골·도움은 내 팀 최근 ${Math.min(10,games.length)}경기 기준입니다.</p>
 <div class="scroll" id="table"></div></section><aside id="player"></aside>`
 playerTable(); infoPlayer()
}
function playerTable(){
 const fold=s=>s.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/\s/g,'')
 const rows=roster.filter(p=>{
  if(!fold(p.name).includes(fold(query)))return false
  switch(group){
   case 'changed':return !!p.change
   case 'played':return p.starts+p.subs>0
   case 'team':return !!p.uid && save?.players.find(x=>x.uid===p.uid)?.team_id===save?.history?.team_id
   case 'prospect':return Number(p.html['나이'])>0 && Number(p.html['나이'])<=21
   default:return true
  }
 })
 rows.sort((a,b)=>{
   const x=a[order],y=b[order]
   if(x==null||y==null)return (x==null)-(y==null)
   const c=typeof x==='string'?x.localeCompare(y):x-y
   return (ascending?c:-c)||a.index-b.index
 })
 $('count').textContent=rows.length
 $('table').innerHTML=`<table><thead><tr>${columns.map(([k,l])=>`<th aria-sort="${k===order?ascending?'ascending':'descending':'none'}"><button data-sort="${k}">${l}${order===k?`<svg width="10" height="9" viewBox="0 0 10 9" fill="currentColor"><path d="${ascending?'M0 7L5 1L10 7':'M0 2L5 8L10 2'}"/></svg>`:''}</button></th>`).join('')}</tr></thead>
 <tbody>${rows.map(p=>`<tr data-select="${p.index}" aria-selected="${p.name===focusPlayer}"><td>${personLinkOrSelect(p)}</td><td>${esc(p.position)}</td><td><b>${num(p.ca)}</b></td><td>${delta(p.change)}</td>${columns.slice(4).map(([k])=>`<td>${num(p[k])}</td>`).join('')}</tr>`).join('')}</tbody></table>${rows.length?'':empty('표시할 선수가 없습니다. 검색어나 필터를 변경하세요.')}`
}
const personLinkOrSelect = p => `<button data-select="${p.index}">${esc(p.name)}</button>`
function infoPlayer(){
 const p=roster.find(r=>r.name===focusPlayer)
 if(!p){$('player').innerHTML=empty('명단 대기 중');return}
 const s=trends[p.uid]||[]
 const line=(k,v)=>`<div class="line"><span>${k}</span><b>${v}</b></div>`
 const recent=p.entries.slice(0,5)
 $('player').innerHTML=`<div class="bio"><h2>${esc(p.name)}</h2><p>${esc(p.position)} · ${esc(p.html['국적'])} · ${esc(p.html['나이'])}세</p>
 <div class="ability"><span>현재 기량 <b>${num(p.ca)}</b></span><span>잠재 기량 <b>${num(p.pa)}</b></span></div></div>
 <div class="profile">
 ${line('이전 저장 대비',delta(p.change))}${line('HTML 대비',delta(p.base))}${line('PA − CA',num(p.growth))}
 ${s.length>1?`<h3>기량 변화 <small>저장 ${s.length}회</small></h3><div class="history">${s.map(([time,ca])=>`<span title="${ts(time)}">${ca}</span>`).join('')}</div>`:''}
 <h3>경기별 출전 <small>체/경</small></h3>
 ${recent.map(({g,a})=>`<button data-jump="${g.id}" class="person-game"><span>${fmtDate(g.date).slice(5)}</span><b>${esc(opponent(g).name)}</b><span>${a.started?'선발':a.played?'교체':'미출전'}</span><b>${pct(a.condition)}</b></button>`).join('')||'<p class="muted">확인한 경기 명단에 없습니다.</p>'}
 <h3>내보낸 명단 <small>${esc(squad.date_hint||'HTML')}</small></h3>
 ${Object.entries(p.html).filter(([k])=>!['이름','포지션','국적','나이'].includes(k)).map(([k,v])=>line(esc(k),esc(v||'—'))).join('')}
 ${line('선수 ID',num(p.uid))}</div>`
}
function live(){
 const r=statusData,o=r?.observed
 if(offline||!o){
  $('page').innerHTML=empty(offline?'저장본입니다. 실시간 경기 정보는 Windows 앱에서 확인하세요.':'전광판이 보이면 경기 기록을 시작합니다. FM 창을 최소화하면 화면 읽기가 잠시 멈춥니다.')
  return
 }
 const label=o.result_confirmed?'종료 확인':o.clock||'결과 미확인'
 const stats=[['슈팅',o.shots],['유효 슈팅',o.on_target],['점유율',o.possession]]
 $('page').innerHTML=`<section class="live-wrap"><h1>최근 전광판 <span>${ts(o.last_seen_unix_ms)}</span></h1>
 <p class="hint">팀명과 점수는 화면에서 읽은 잠정값입니다. 경기 분석에는 저장 파일에서 확인한 기록을 사용합니다.</p>
 <div class="board"><div class="scores"><div class="club">${iconShirt(0)}<h2>${esc(o.home)}</h2></div><div class="final"><div>${o.score[0]}<em>–</em>${o.score[1]}</div><small>${esc(label)}</small></div><div class="club">${iconShirt(1)}<h2>${esc(o.away)}</h2></div></div></div>
 <div class="measures">${stats.map(([n,m])=>compare(n,m?.values[0],m?.values[1],n==='점유율')+`<small>${m?'확인 '+ts(m.observed_unix_ms):'패널 미확인'}</small>`).join('')}</div>
 <h3>점수 변화 관측</h3>${o.score_changes.map(c=>`<div class="line"><span>${esc(c.clock)} · ${ts(c.observed_unix_ms)}</span><b>${c.score[0]} – ${c.score[1]}</b></div>`).join('')}</section>`
}
function sources(){
 const r=statusData,s=r?.sources
 const entries=[
  ['상태',offline?'오프라인 분석':r?.status],['마지막 화면 확인',ts(r?.last_success_unix_ms)],
  ['저장 파일',save?.source],['수정 시각',ts(save?.file_modified_unix_ms)],['가져온 시각',ts(save?.imported_unix_ms)],
  ['선수 연결',`${save?.players.length||0} / ${squad?.players.length||0}명`],
  ['상세 경기',`${games.length}경기 · 검증 보류 ${save?.history?.skipped??0}경기`],
  ['명단 기준',squad?.source],['HTML 수정 시각',ts(squad?.file_modified_unix_ms)],['세이브 이력',r?.history_error||(!offline && trends && Object.keys(trends).length?'SQLite 저장됨':'—')]
 ]
 $('page').innerHTML=`<div class="live-wrap"><h1>수집 상태와 자료 출처</h1>
 ${entries.map(([x,y])=>`<div class="line"><span>${x}</span><b>${esc(y)}</b></div>`).join('')}
 <p class="muted">선수단 HTML은 문서 폴더의 Sports Interactive / Football Manager 2020에서 찾습니다. 이름·포지션·현재 기량·잠재 기량을 포함해 내보내세요. 선수와 경기 기록은 games 폴더에서 최근에 수정된 세이브를 사용합니다.</p>
 <p class="muted">체/경은 해당 경기의 표시값입니다. 집계에는 확인된 경기만 포함합니다. — 표시는 자료가 없거나 검증을 보류한 값입니다.</p></div>`
}
function jump(id){
 if(!games.some(f=>f.id===id))return
 fixtureId=id; page='match';detail='numbers';league='';render()
}
document.addEventListener('click',e=>{
 const b=e.target.closest('button,tr[data-select]')
 if(!b)return
 const d=b.dataset
 if(d.page){page=d.page;render()}
 if(d.match){
  fixtureId=Number(d.match)
  document.querySelectorAll('#gameList button').forEach(x=>x.setAttribute('aria-pressed',x.dataset.match===d.match))
  matchDetail()
  $('detail').scrollTop=0
  $('gameList').querySelector('[aria-pressed=true]')?.scrollIntoView({block:'nearest'})
 }
 if(d.detail){detail=d.detail;matchDetail();document.querySelector('[data-detail="'+detail+'"]')?.focus({preventScroll:true})}
 if(d.player){focusPlayer=roster[Number(d.player)].name;page='players';query='';group='';render()
  $('table').querySelector('[aria-selected=true]')?.scrollIntoView({block:'nearest'})}
 if(d.select){
  focusPlayer=roster[Number(d.select)].name
  document.querySelectorAll('#table tbody tr').forEach(t=>t.setAttribute('aria-selected',t.dataset.select===d.select))
  infoPlayer();$('player').scrollTop=0
 }
 if(d.jump)jump(Number(d.jump))
 if(d.sort){
   ascending=order===d.sort?!ascending:['name','position'].includes(d.sort)
   order=d.sort;playerTable();document.querySelector('[data-sort="'+order+'"]')?.focus({preventScroll:true})
 }
})
document.addEventListener('change',e=>{
 if(e.target.id==='league'){league=e.target.value;fixtureId=available()[0]?.id;render()}
 if(e.target.id==='group'){group=e.target.value;playerTable()}
})
document.addEventListener('input',e=>{if(e.target.id==='query'){query=e.target.value;playerTable()}})
window.chrome?.webview?.addEventListener('message',e=>receive(e.data))
setInterval(()=>{if(!offline)status()},2000)
