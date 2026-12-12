'use strict'
const $ = id => document.getElementById(id)
const esc = value => String(value??'—').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const ts = t => t ? new Date(t).toLocaleString('sv-SE').slice(0,19) : '—'
const ratio = (a,b) => a==null || !b ? null : Number((100*a/b).toFixed(1))
const pct = x => x==null ? '—' : x+'%'
const num = x => x??'—'
const signed = x => x==null?'—':x>0?'+'+x:String(x)
const delta = x => `<strong class="${x>0?'gain':x<0?'loss':'neutral'}">${signed(x)}</strong>`
const sum = (arr,f) => arr.reduce((s,x)=>s+f(x),0)
const fmtDate = d => esc(d).replaceAll('-','.')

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

const A=MatchAnalysis
const {team,opponent}=A
const filters={league:'',venue:'',limit:10}
let squad=null, save=null, games=[], roster=[], statusData=null, trends={}, offline=false
let page='match', detail='numbers', focusPlayer='', query='', group='', order='ca', ascending=false
let view=A.scope([],filters), notice='', previousMatch=null
const position=a=>!a?'명단 미확인':a.started?'선발':a.played?'교체':'미출전'
const selectorLabel=()=>`${filters.league||'모든 대회'} · ${filters.venue===''?'홈·원정':filters.venue==='0'?'홈':'원정'}`
const arrow='<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="m6 3 5 5-5 5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>'

function setScope(pinned, receiving=false) {
 const next=A.scope(games,filters,pinned)
 if(receiving && pinned && !next.pinned){
  notice='새 저장본에서 선택한 경기를 찾지 못했습니다.'
 }else if(!receiving)notice=''
 view=next
 roster=A.players(squad,save,view)
 if(!roster.some(p=>p.key===focusPlayer)){
  focusPlayer=roster.find(p=>p.uid!=null)?.key||roster[0]?.key
 }
}

function rememberMatch(){
 if(!$('gameList'))return
 const list=$('gameList'), panel=$('detail')
 previousMatch={
  key:view.fixture && A.key(view.fixture), first:view.list[0] && A.key(view.list[0]),
  top:list.scrollTop,left:list.scrollLeft,detailTop:panel.scrollTop,windowTop:window.scrollY,
  statsLeft:panel.querySelector('.scroll')?.scrollLeft||0,
  expanded:[...panel.querySelectorAll('details[open]')].map(d=>d.dataset.metric)
 }
}

function receive(v){
 if(v.static)offline=true
 if('squad' in v){
  rememberMatch()
  squad=v.squad; save=v.save; games=save?.history?.matches||[]; trends=v.trends||{}
  document.title=`FM20 Companion · ${save?.history?games.length+'경기':'경기 분석 대기'} · ${squad?.players?.length??0}명`
  if(filters.league && !games.some(f=>f.competition===filters.league))filters.league=''
  setScope(view.pinned,true)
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
 const warnings=[notice,s?.html_warning,r?.history_error,save?.history?.warning, stale?'화면 갱신이 끊겼습니다. 마지막 관측값을 표시합니다.':'',s?.save_status?.includes('보류')?s.save_status:null].filter(Boolean)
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
 const list=view.list
 const competitions=[...new Set(games.map(f=>f.competition))]
 const options=(items,value)=>items.map(([id,label])=>`<option value="${esc(id)}" ${id===value?'selected':''}>${esc(label)}</option>`).join('')
 $('page').innerHTML=`<aside class="games"><div class="tools">
 <div class="list-title"><h1>경기 기록 <span>${save?.history?list.length:'확인 중'}</span></h1>
 <button id="latest" aria-pressed="${!view.pinned}" ${list.length?'':'disabled'} title="새 경기 수신 시 최신 경기로 이동">최신 자동</button></div>
 <select id="league" aria-label="대회 선택">${options([['','모든 대회'],...competitions.map(c=>[c,c])],filters.league)}</select>
 <div class="scope-tools">
 <select id="venue" aria-label="우리 팀 경기 장소">${options([['','홈·원정'],['0','홈'],['1','원정']],filters.venue)}</select>
 <select id="limit" aria-label="분석 경기 수">${options([[5,'5경기'],[10,'10경기']],filters.limit)}</select></div></div>
 <div class="game-list" id="gameList">${list.map(f=>`<button class="game" data-match="${esc(A.key(f))}" aria-pressed="${view.fixture===f}">
 ${outcome(f)}<span class="opp"><b>${esc(opponent(f).name)}</b><small>${fmtDate(f.date)} · ${versus(f)}</small></span>
 <span class="result" title="우리 팀 득점 – 실점">${team(f).score} <span>–</span> ${opponent(f).score}</span></button>`).join('')||empty(games.length?'조건에 맞는 경기가 없습니다.':'경기 기록 대기 중')}</div></aside>
 <section id="detail"></section>`
 matchDetail()
 const old=previousMatch
 if(old && view.fixture && old.key===A.key(view.fixture)){
  for(const row of document.querySelectorAll('details[data-metric]'))row.open=old.expanded.includes(row.dataset.metric)
  $('detail').scrollTop=old.detailTop
  const stats=$('detail').querySelector('.scroll')
  if(stats)stats.scrollLeft=old.statsLeft
  if(window.innerWidth<=740)window.scrollTo(0,old.windowTop)
  if(old.first===A.key(list[0])){
   $('gameList').scrollTop=old.top
   $('gameList').scrollLeft=old.left
   return
  }
 }
 revealSelection()
}
function revealSelection(){
 const button=$('gameList').querySelector('[aria-pressed=true]')
 if(!button)return
 const box=$('gameList'), rect=button.getBoundingClientRect(), parent=box.getBoundingClientRect()
 if(rect.top<parent.top)box.scrollTop+=rect.top-parent.top
 else if(rect.bottom>parent.bottom)box.scrollTop+=rect.bottom-parent.bottom
 if(rect.left<parent.left)box.scrollLeft+=rect.left-parent.left
 else if(rect.right>parent.right)box.scrollLeft+=rect.right-parent.right
}
function matchDetail(){
 const f=view.fixture
 if(!f){
  $('detail').innerHTML=games.length
   ? `<div class="empty">선택한 대회와 장소에 해당하는 경기가 없습니다.<br><button id="resetScope">전체 경기 보기</button></div>`
   : empty(!squad?'선수단 HTML을 기다리고 있습니다. 상단 상태에서 설정을 확인하세요.':save?.history?.warning||'세이브를 분석하면 이곳에 지난 경기와 주요 지표가 표시됩니다.')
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
 ${f.goals.length?`<div class="scorers">${strikes.join('')}</div>`:''}</div>`
 const tabs=[['numbers','주요 지표'],['duel','양 팀 비교'],['lineup','선수 기록'],['form','최근 흐름']]
 $('detail').insertAdjacentHTML('beforeend',`
 <div class="tabs">${tabs.map(([id,label])=>`<button data-detail="${id}" aria-pressed="${detail===id}">${label}</button>`).join('')}
 <small>${esc(selectorLabel())} · ${filters.limit}경기</small></div>
 ${view.sameDay.length?`<p class="muted">같은 날짜의 다른 ${view.sameDay.length}경기는 순서를 알 수 없어 집계에서 제외했습니다.</p>`:''}
 <div id="sheet"></div>`)
 if(detail==='numbers')numbers(f)
 if(detail==='duel')duel(f)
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

function showMetric(x,rate,average=false){
 if(x==null)return '—'
 return (rate||average?x.toFixed(1):x)+(rate?'%':'')
}
function sampleRow(x,rate,selected=false){
 const f=x.fixture
 const value=x.reason?`제외 · ${x.reason}`:showMetric(x.value,rate)
 const name=`${fmtDate(f.date)} · ${esc(opponent(f).name)} (${versus(f)})`
 return `<div class="sample${selected?' current':''}">
 <span>${selected?'선택 경기':esc(f.competition)}</span>
 ${selected?`<b>${name}</b>`:`<button data-match="${esc(A.key(f))}">${name}</button>`}
 <span>${rate&&!x.reason?`${x.n} / ${x.d}`:''}</span><strong>${value}</strong></div>`
}
function metricRow(metric){
 const {current,samples,count,sum,units,average,change}=A.compare(view,metric)
 const rate=!!metric.denominator
 const diff=change==null?null:Number(change.toFixed(1))
 const deltaText=diff==null?'—':`${diff>0?'+':''}${diff.toFixed(1)}${rate?'%p':'회'}`
 const tone=!diff?'neutral':(metric.against?-diff:diff)>0?'gain':'loss'
 const timeline=[...samples].reverse().concat(current)
 const max=Math.max(1,...timeline.map(x=>x.value??0))
 const bars=timeline.map(x=>`<i class="${x.reason?'missing':''}" style="height:${x.reason||!x.value?2:Math.max(3,Math.round(x.value/max*24))}px"></i>`).join('')
 const note=!count?'비교 가능한 기록이 없습니다.':rate?`합계 ${sum} / ${units} · 유효한 경기의 합산 비율`:`총 ${sum}회 · ${count}경기 평균`
 return `<details class="metric" data-metric="${metric.id}">
 <summary class="metric-grid">
 <span>${arrow}${metric.label}</span><span class="bars" aria-hidden="true">${bars}</span>
 <strong>${showMetric(current.value,rate)}</strong><span>${showMetric(average,rate,true)}</span>
 <b class="${tone}">${deltaText}</b><small>${count} / ${samples.length}</small></summary>
 <div class="sample-list"><b>${note}</b>${sampleRow(current,rate,true)}
 ${samples.map(x=>sampleRow(x,rate)).join('')}</div></details>`
}
function numbers(f){
 const n=view.prior.length
 const subtitle=n?`${n<filters.limit?'비교 가능한 이전 경기 ': '직전 '}${n}경기`:'이전 경기 없음'
 $('sheet').innerHTML=`<div class="section-title"><h3>${esc(team(f).name)} 경기 비교</h3>
 <span>${subtitle} · 지표를 열면 경기별 기록을 볼 수 있습니다.</span></div>
 <div class="metric-grid metric-head"><span>지표</span><span>과거부터 이번까지</span><span>이번</span>
 <span>직전 평균</span><span>차이</span><span>유효 / 전체</span></div>
 ${A.metrics.map(metricRow).join('')}
 <p class="muted">직전 평균에는 선택 경기를 포함하지 않습니다. 비율은 확인된 경기의 합계로 계산합니다. 승무패는 저장된 득점 기준이며 승부차기는 별도로 판독하지 않습니다.</p>`
}
function duel(f){
 const [h,a]=f.sides
 const stats=[['슈팅',x=>x.shots],['유효 슈팅',x=>x.on_target],['유효 슈팅률',x=>ratio(x.on_target,x.shots),true],['패스 시도',x=>x.passes],['패스 성공',x=>x.completed],['패스 성공률',x=>ratio(x.completed,x.passes),true]]
 $('sheet').innerHTML=`<div class="vs"><span>${esc(h.name)}</span><span>${esc(a.name)}</span></div>
 ${stats.map(([name,fn,p])=>compare(name,fn(h),fn(a),p)).join('')}
 <div class="footnote"><span>저장된 전술</span> ${esc(f.tactics[0]||'미확인')}<small>경기 중 변경 시점 미확인</small></div>`
}
function lineup(f){
 const goals=sum(f.lineup.filter(p=>p.played),p=>p.goals)
 $('sheet').innerHTML=`<div class="scroll"><table><thead><tr><th>${esc(team(f).name)}</th><th>출전</th><th>골</th><th>도움</th><th>슈팅</th><th>유효</th><th>패스 성공/시도</th><th>성공률</th><th>체/경</th></tr></thead>
 <tbody>${f.lineup.map(p=>`<tr><td><button data-player="${A.playerKey(p.uid)}">${esc(p.name)}</button></td><td>${position(p)}</td>
 ${[p.goals,p.assists,p.shots,p.on_target,`${p.completed} / ${p.passes}`,pct(ratio(p.completed,p.passes))].map(v=>`<td>${p.played?num(v):'—'}</td>`).join('')}
 <td>${pct(p.condition)}</td></tr>`).join('')}</tbody></table></div>
 ${goals===team(f).score?'':`<p class="comparison">팀 득점 ${team(f).score}골 · 선수 득점 합계 ${goals}골. 차이는 개인 기록에 배정하지 않았습니다.</p>`}
 <p class="muted">체/경은 해당 경기 기록에 남은 수치입니다. 이름을 누르면 당시 출전 기록을 확인할 수 있습니다.</p>`
}
function form(){
 const list=view.recent,n=list.length
 const wins=s=>list.filter(x=>verdict(x)===s).length
 const max=Math.max(1,...list.flatMap(g=>g.sides.map(s=>s.shots)))
 const average=fn=>(sum(list,x=>fn(x).shots)/n).toFixed(1)
 const valid=list.filter(g=>team(g).on_target!=null)
 const targetAvg=valid.length?(sum(valid,g=>team(g).on_target)/valid.length).toFixed(1):'—'
 $('sheet').innerHTML=`<div class="trend"><h3>${wins('승')}승 ${wins('무')}무 ${wins('패')}패 <span>${sum(list,x=>team(x).score)}득점 · ${sum(list,x=>opponent(x).score)}실점</span></h3>
 <p>선택 경기까지 ${n}경기 · 평균 슈팅 ${average(team)}회 · 허용 슈팅 ${average(opponent)}회 · 유효 슈팅 ${targetAvg} (${valid.length}경기 확인)</p></div>
 <div class="legend"><i></i>슈팅 <i></i>허용 슈팅</div>
 ${list.map(x=>`<button data-match="${esc(A.key(x))}" class="recent">${outcome(x)}<span>${fmtDate(x.date).slice(5)}</span>
 <b>${esc(opponent(x).name)} <small>${versus(x)}</small></b><strong>${team(x).score} – ${opponent(x).score}</strong>
 <div><i style="width:${team(x).shots/max*100}%"></i><i style="width:${opponent(x).shots/max*100}%"></i></div>
 <span>${team(x).shots} / ${opponent(x).shots}</span></button>`).join('')}
 <p class="muted">승무패는 저장된 득점 기준입니다. 승부차기는 따로 판독하지 않습니다.</p>`
}

const columns=[['name','선수'],['position','포지션'],['ca','CA'],['change','직전 대비'],['pa','PA'],['named','명단'],['starts','선발'],['subs','교체'],['goals','골'],['assists','도움']]
function players(){
 const f=view.fixture
 const groups=[['','현재 명단'],['named','기간 내 경기 명단'],['team','주요 팀'],['changed','기량 변동'],['played','기간 내 출전'],['prospect','21세 이하']]
 $('page').innerHTML=`<section class="roster"><div class="toolbar"><h1>선수단 <span id="count"></span></h1>
 <label class="search">${searchIcon}<input id="query" value="${esc(query)}" type="search" placeholder="선수 이름 검색" aria-label="선수 이름 검색"></label>
 <select id="group" aria-label="선수 필터">${groups.map(([k,t])=>`<option value="${k}" ${group===k?'selected':''}>${t}</option>`).join('')}</select></div>
 <p class="hint">${f?`${esc(selectorLabel())} · ${fmtDate(f.date)}까지 ${view.recent.length}경기 · 명단은 해당 기간에 이름이 확인된 경기 수입니다.`:'집계할 경기가 없습니다. 경기 분석에서 범위를 확인하세요.'}
 <br>CA·PA는 최신 저장 기준입니다. ${ts(save?.file_modified_unix_ms)}</p>
 <div class="scroll" id="table"></div></section><aside id="player"></aside>`
 playerTable()
}
const sortIcon='<svg width="10" height="9" viewBox="0 0 10 9" aria-hidden="true"><path fill="currentColor" d="M0 2L5 8L10 2"/></svg>'
function playerTable(){
 const fold=s=>s.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/\s/g,'')
 const rows=roster.filter(p=>{
  if(!fold(p.name).includes(fold(query)))return false
  switch(group){
   case 'named':return p.named>0
   case 'played':return p.starts+p.subs>0
   case 'changed':return !!p.change
   case 'team':return p.teamId!=null && p.teamId===save?.history?.team_id
   case 'prospect':return Number(p.html?.['나이'])>0 && Number(p.html['나이'])<=21
   default:return !!p.html
  }
 })
 rows.sort((a,b)=>{
  const x=a[order],y=b[order]
  if(x==null||y==null)return (x==null)-(y==null)
  const c=typeof x==='string'?x.localeCompare(y):x-y
  return ascending?c:-c
 })
 if(!rows.some(p=>p.key===focusPlayer))focusPlayer=rows[0]?.key
 $('count').textContent=rows.length
 $('table').innerHTML=`<table><thead><tr>${columns.map(([k,l])=>`<th aria-sort="${k===order?ascending?'ascending':'descending':'none'}"><button data-sort="${k}">${l}${order===k?sortIcon:''}</button></th>`).join('')}</tr></thead>
 <tbody>${rows.map(p=>`<tr data-select="${p.key}" aria-selected="${p.key===focusPlayer}">
 <td><button data-select="${p.key}">${esc(p.name)}</button></td><td>${esc(p.position)}</td><td><b>${num(p.ca)}</b></td><td>${delta(p.change)}</td>
 <td>${num(p.pa)}</td><td>${p.named||'—'}</td>${columns.slice(6).map(([k])=>`<td>${num(p[k])}</td>`).join('')}</tr>`).join('')}</tbody></table>
 ${rows.length?'':empty('표시할 선수가 없습니다. 검색어나 필터를 변경하세요.')}`
 infoPlayer()
}
function infoPlayer(){
 const p=roster.find(r=>r.key===focusPlayer)
 if(!p){$('player').innerHTML=empty('선택한 선수가 없습니다.');return}
 const s=trends[p.uid]||[]
 const line=(k,v)=>`<div class="line"><span>${k}</span><b>${v}</b></div>`
 const f=view.fixture
 const a=p.entries.find(x=>x.g===f)?.a
 const entries=p.entries.filter(x=>x.g!==f)
 const historyRow=({g,a})=>`<button data-jump="${esc(A.key(g))}" class="person-game">
 <span>${fmtDate(g.date)}</span><b>${esc(opponent(g).name)}</b><span>${position(a)}</span><b>${pct(a.condition)}</b></button>`
 const label=p.html?[p.position,p.html['국적'],p.html['나이']&&`${p.html['나이']}세`].filter(Boolean).map(esc).join(' · '):'경기 기록 · 현재 명단에 없음'
 const stats=a?.played?`${line('골 / 도움',`${a.goals} / ${a.assists}`)}${line('슈팅 / 유효',`${a.shots} / ${a.on_target}`)}
 ${line('패스 성공/시도',`${a.completed} / ${a.passes} · ${pct(ratio(a.completed,a.passes))}`)}`:''
 $('player').innerHTML=`<div class="bio"><h2>${esc(p.name)}</h2><p>${label}</p>
 ${p.html?`<div class="ability"><span>현재 기량 <b>${num(p.ca)}</b></span><span>잠재 기량 <b>${num(p.pa)}</b></span></div>
 <p>저장 기준 · ${ts(save?.file_modified_unix_ms)}</p>`:''}</div>
 <div class="profile">
 ${f?`<button id="backMatch">${arrow}선택 경기로 돌아가기</button>
 <h3>${esc(opponent(f).name)} <small>${fmtDate(f.date)}</small></h3>
 ${line('출전',position(a))}${stats}${a?line('당시 체/경',pct(a.condition)):''}
 <h3>선택 경기까지 ${view.recent.length}경기</h3>
 ${line('명단 확인',`${p.named} / ${view.recent.length}경기`)}
 ${p.named?`${line('선발 / 교체 / 미출전',`${p.starts} / ${p.subs} / ${p.named-p.starts-p.subs}`)}
 ${line('골 / 도움',`${p.goals} / ${p.assists}`)}`:'<p class="muted">이 기간의 경기 명단에서 확인되지 않았습니다.</p>'}
 <h3>이전 경기 명단 <small>체/경</small></h3>
 ${entries.slice(0,5).map(historyRow).join('')||'<p class="muted">선택한 범위에 이전 기록이 없습니다.</p>'}
 ${entries.length>5?`<details><summary>이전 ${entries.length-5}경기 더 보기</summary>${entries.slice(5).map(historyRow).join('')}</details>`:''}`:''}
 ${p.html?`<h3>저장 시점의 기량</h3>
 ${line('이전 저장 대비',delta(p.change))}${line('HTML 대비',delta(p.base))}${line('PA − CA',num(p.growth))}
 ${save?.compared_save_unix_ms?line('이전 저장',ts(save.compared_save_unix_ms)):''}
 ${s.length>1?`<h3>기량 변화 <small>저장 ${s.length}회</small></h3><div class="history">${s.map(([time,ca])=>`<span title="${ts(time)}">${ca}</span>`).join('')}</div>`:''}
 ${offline?'<p class="muted">전체 기량 이력은 Windows 앱에서 확인할 수 있습니다.</p>':''}
 <h3>내보낸 명단 <small>${esc(squad.date_hint||'HTML')}</small></h3>
 ${Object.entries(p.html).filter(([k])=>!['이름','포지션','국적','나이'].includes(k)).map(([k,v])=>line(esc(k),esc(v||'—'))).join('')}`:''}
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

function navigate(next){
 if(page==='match')rememberMatch()
 page=next
 render()
 status()
}
function jump(key){
 if(!view.list.some(g=>A.key(g)===key))return
 setScope(key)
 previousMatch=null
 detail='numbers'
 page='match'
 render()
 status()
}
function changeRange(){
 const key=view.fixture && A.key(view.fixture)
 const next=A.scope(games,filters,key)
 const preserve=next.pinned && (view.pinned || next.fixture!==next.list[0])
 setScope(preserve?key:null)
 previousMatch=null
 render()
 status()
}
document.addEventListener('click',e=>{
 const b=e.target.closest('button,tr[data-select]')
 if(!b)return
 const d=b.dataset
 if(d.page)return navigate(d.page)
 if(b.id==='resetScope'){
  filters.league=''; filters.venue=''
  return changeRange()
 }
 if(b.id==='latest'){
  setScope(view.pinned?null:A.key(view.fixture))
  previousMatch=null
  render()
  status()
  $('latest').focus({preventScroll:true})
  return
 }
 if(d.match){
  const fromList=b.classList.contains('game')
  if(!fromList)return jump(d.match)
  setScope(d.match)
  document.querySelectorAll('#gameList button').forEach(x=>x.setAttribute('aria-pressed',x.dataset.match===d.match))
  $('latest').setAttribute('aria-pressed','false')
  matchDetail()
  $('detail').scrollTop=0
  revealSelection()
  status()
 }
 if(d.detail){
  detail=d.detail
  matchDetail()
  document.querySelector('[data-detail="'+detail+'"]').focus({preventScroll:true})
 }
 if(d.player){
  focusPlayer=d.player
  query=''
  group=roster.find(p=>p.key===focusPlayer)?.html?'':'named'
  navigate('players')
  $('table').querySelector('[aria-selected=true]')?.scrollIntoView({block:'nearest'})
  if(window.innerWidth<=740)$('player').scrollIntoView({block:'start'})
 }
 if(b.id==='backMatch')navigate('match')
 if(d.select){
  focusPlayer=d.select
  document.querySelectorAll('#table tbody tr').forEach(t=>t.setAttribute('aria-selected',t.dataset.select===d.select))
  infoPlayer()
  $('player').scrollTop=0
 }
 if(d.jump)jump(d.jump)
 if(d.sort){
  ascending=order===d.sort?!ascending:['name','position'].includes(d.sort)
  order=d.sort
  playerTable()
  document.querySelector('[data-sort="'+order+'"]').focus({preventScroll:true})
 }
})
document.addEventListener('change',e=>{
 const id=e.target.id
 if(['league','venue','limit'].includes(id)){
  filters[id]=id==='limit'?Number(e.target.value):e.target.value
  changeRange()
  $(id).focus({preventScroll:true})
 }
 if(id==='group'){group=e.target.value;playerTable()}
})
document.addEventListener('input',e=>{if(e.target.id==='query'){query=e.target.value;playerTable()}})
window.chrome?.webview?.addEventListener('message',e=>receive(e.data))
setInterval(()=>{if(!offline)status()},2000)
