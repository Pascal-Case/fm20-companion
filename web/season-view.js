'use strict'

const Season = (() => {
 const S=SeasonAnalysis
 const unique=a=>[...new Set(a)]
 const full=n=>n==null?'—':n.toLocaleString('ko-KR')
 const dec=n=>n==null?'—':n.toFixed(2)
 const percent=n=>n==null?'—':dec(n)+'%'
 const diff=n=>delta(n==null?null:Number(n.toFixed(2)))
 const tabs={band:'득점 구간',interval:'전술별 90분',method:'진행 방식',attack:'슈팅과 전환율',shape:'상대 포메이션',player:'선수 출전',role:'선발 역할',preset:'선발 전술'}
 const settings=new Map()
 let sequence=0,goalRequest=0,goalError=''
 let state,files=[],manual='',preview=null,request=0,pending='',error='',listed=false
 let groups=[],reviews=[],targetKey='',returnPoint=null
 let filtersOpen=false
 function reset(){
  state={start:7,year:'',league:null,venue:'',tactic:'',method:'',mode:'band',group:'',player:'',second:'',role:'DLF',sort:'date',blank:false,totals:false,situation:'',scope:'',basis:''}
 }
 reset()
 const active=()=>manual?preview?.save:save
 const source=()=>manual?'시즌 결산 · 직접 선택 · '+manual:null
 const bridge=()=>!offline && window.chrome?.webview
 function send(kind){
  if(!bridge())return
  pending=kind
  error=''
  request=++sequence
  const message={season:kind,id:request}
  if(kind==='preview')message.file=manual
  bridge().postMessage(message)
 }
 function receive(reply){
  if(goalRequest&&reply.id===goalRequest){
   goalRequest=0
   goalError=reply.stored?'':'목표를 이 창에만 적용했습니다. '+(reply.error||'저장 오류')
   if(page==='season'&&$('sn-message'))$('sn-message').textContent=goalError
   return
  }
  if(!pending||(reply.id!=null && reply.id!==request))return
  if(reply.error)error=reply.error
  else if(pending==='list' && Array.isArray(reply.files)){
   files=reply.files
   goalError=reply.goal_error||''
   for(const [key,[goals,count]] of Object.entries(reply.goals||{})){
    if(goals>0&&goals<=9999&&count>0&&count<=999&&!settings.has(key))settings.set(key,{goals,count})
   }
   listed=true
  }else if(pending==='preview' && manual && reply.save?.source===manual && reply.squad){
   preview=reply
  }else error='저장본 확인 실패 · 다시 읽어 주세요.'
  pending=''
  if(page==='season')paint()
 }
 function select(key,label,items,value=state[key]){
  const html=items.map(([k,text])=>`<option value="${esc(k)}"${String(k)===String(value)?' selected':''}>${esc(text)}</option>`).join('')
  return `<label>${label}<select id="sn-${key}" data-filter="${key}">${html}</select></label>`
 }
 function asOf(s){
  return s.management?.as_of||(s.year&&s.day_code?new Date(Date.UTC(s.year,0,s.day_code)).toISOString().slice(0,10):s.history?.matches?.[0]?.date)
 }
 function header(s){
  const first=s?.history?.matches?.[0]
  const auto=save?.source?'자동 · '+save.source:'최신 저장본 자동 선택'
  const pick=unique([...files,...(manual?[manual]:[])])
  return `<div class="sn-top"><h1>시즌 결산 <span>${first?esc(team(first).name):''} ${s?.year&&s.day_code?fmtDate(asOf(s)):''}</span></h1>
   ${bridge()?`<div class="sn-files">${select('file','분석 저장본',[['',auto],...pick.map(k=>[k,k])],manual)}
   <button data-season="refresh" id="sn-refresh" ${pending?'disabled':''}>${pending?'읽는 중…':'새로고침'}</button></div>`:''}</div>
   <p id="sn-message" role="status">${esc(goalError)}</p>
   ${error?`<p class="sn-warn" role="alert">${esc(error)}</p>`:''}`
 }
 function scope(s){
  const all=s.history.matches
  const {start}=state
  const years=unique(all.map(f=>S.yearOf(f.date,start))).sort((a,b)=>b-a)
  if(state.year!=='all'&&!years.includes(Number(state.year))){
   const league=all.find(f=>competitionLabel(f.competition).tone==='premier')
   state.year=String(league?S.yearOf(league.date,start):years[0])
  }
  const current=state.year==='all'?all:all.filter(f=>S.yearOf(f.date,start)===Number(state.year))
  const leagues=unique(current.map(f=>f.competition))
  if(state.league===null||(state.league&&!leagues.includes(state.league))){
   state.league=leagues.find(c=>competitionLabel(c).tone==='premier')||''
  }
  const base=current.filter(f=>!state.league||f.competition===state.league)
  const tactics=[['','전체 전술'],...unique(base.map(S.version).filter(Boolean)).map(v=>['v:'+v,v+' 전체']),
   ...unique(base.map(S.preset)).map(t=>['t:'+t,t])]
  if(!tactics.some(([k])=>k===state.tactic))state.tactic=''
  const candidates=S.filtered(base,{venue:state.venue,tactic:state.tactic})
  const methods=[['','전체 진행 · '+candidates.length],...Object.entries(S.playLabels)
   .map(([id,label])=>[id,label+' · '+candidates.filter(f=>S.playMode(f)===id).length])]
  const list=S.filtered(candidates,{method:state.method})
  targetKey=JSON.stringify([s.club_id??s.history.team_id,s.source,start,state.year,state.league])
  const premier=competitionLabel(state.league).tone==='premier'
  const goal=settings.get(targetKey)??(premier?{goals:190,count:38}:null)
  const whole=state.year!=='all' && !!state.league && !state.venue && !state.tactic && !state.method
  const past=S.yearOf(asOf(s),start)>Number(state.year)
  const cutoff=s.history.from && s.history.from>`${state.year}-${String(start).padStart(2,'0')}-01`
  const stats=S.summarize(list)
  const partial=!!(whole&&goal&&stats.n<goal.count&&(past||cutoff||s.history.skipped>0))
  const pace=whole&&goal?S.pace(stats,goal.goals,goal.count,partial):null
  const custom=[start!==7,state.venue,state.tactic,state.method].filter(Boolean).length
  const controls=`<div class="sn-filters">
    ${select('year','시즌',[...years.map(y=>[y,S.yearLabel(y,start)]),['all','저장본 전체']])}
    ${select('league','대회',[['','전체 대회'],...leagues.map(c=>[c,competitionLabel(c).full])])}
    <button data-season="filters" id="sn-filters" aria-expanded="${filtersOpen}" aria-controls="sn-extra">상세 조건${custom?' '+custom:''} ${arrow}</button>
    <div id="sn-extra">
     ${select('start','시즌 시작',Array.from({length:12},(_,i)=>[i+1,(i+1)+'월']))}
     ${select('venue','장소',[['','홈 · 원정'],['0','홈'],['1','원정']])}
     ${select('tactic','선발 기록',tactics)}
     ${select('method','진행 방식',methods)}
    </div>
    <button data-season="clear" id="sn-clear">조건 초기화</button></div>`
  return {stats,list,base:S.filtered(base,{method:state.method}),goal,whole,pace,partial,controls}
 }
 function graph(figure,{list,pace,partial,goal}){
  const fixtures=[...list].sort((a,b)=>a.date.localeCompare(b.date))
  let total=0
  const series=[0,...fixtures.map(f=>total+=team(f).score)]
  if(partial)pace=null
  const count=pace?goal.count:list.length
  const max=Math.max(total,pace?goal.goals:0,1)
  const x=i=>440*i/count+5
  const y=v=>Math.round(88-80*v/max)
  const points=series.map((v,i)=>`${x(i)},${y(v)}`).join(' ')
  figure.innerHTML=`<figcaption>누적 득점 <b>${total}골</b>${pace?`<span>목표 ${goal.goals}골</span>`:''}</figcaption>
   <svg viewBox="0 0 450 95" role="img" aria-label="${list.length}경기 누적 ${total}골${pace?', 목표 '+goal.goals+'골':''}">
   <defs><linearGradient id="sn-area" x2="0" y2="1">
    <stop stop-color="var(--accent)" stop-opacity=".4"/>
    <stop offset="1" stop-color="var(--accent)" stop-opacity=".03"/>
   </linearGradient></defs>
   <path d="M5 8H445 M5 48H445 M5 88H445" fill="none" stroke="var(--border)"/>
   <polygon points="${points} ${x(list.length)},88" fill="url(#sn-area)"/>
   ${pace?`<path d="M5 88L445 ${y(goal.goals)}" stroke="var(--previous)" stroke-width="2" stroke-dasharray="6 4"/>`:''}
   <polyline points="${points}" stroke="var(--accent)" stroke-width="2.8" fill="none" stroke-linejoin="round"/>
   <g><path d="M0 8V88" stroke="var(--accent)" stroke-dasharray="3 3"/>
    <circle r="4" fill="var(--ink)" stroke="var(--accent)" stroke-width="2"/></g></svg>
   <div><small>0</small><small>${count}경기</small></div>
   <div class="sn-point"><span></span><b></b></div>`
  const svg=figure.querySelector('svg'),cursor=svg.querySelector('g')
  const caption=figure.querySelector('.sn-point')
  const last=list.length
  let index
  function selectPoint(value){
   const i=Math.max(1,Math.min(last,value))
   if(i===index)return
   index=i
   const f=fixtures[i-1],[home,away]=f.sides
   cursor.setAttribute('transform',`translate(${x(i)} 0)`)
   cursor.querySelector('circle').setAttribute('cy',y(series[i]))
   const match=`${f.date.replaceAll('-','.')} · ${home.name} ${home.score} – ${away.score} ${away.name}`
   const running=`${i}경기 · ${series[i]}골`
   caption.firstElementChild.textContent=match
   caption.firstElementChild.title=match
   caption.lastElementChild.textContent=running
   if(last>1){
    svg.setAttribute('aria-valuenow',i)
    svg.setAttribute('aria-valuetext',match+', '+running)
   }
  }
  selectPoint(last)
  if(last===1)return
  svg.id='sn-plot'
  svg.setAttribute('role','slider')
  svg.setAttribute('tabindex','0')
  svg.setAttribute('aria-valuemin',1)
  svg.setAttribute('aria-valuemax',last)
  // Convert the pointer to chart coordinates, including any SVG letterboxing.
  svg.onpointermove=svg.onpointerdown=e=>{
   const px=new DOMPoint(e.clientX,e.clientY).matrixTransform(svg.getScreenCTM().inverse()).x
   selectPoint(Math.round((px-5)*count/440))
  }
  svg.onpointerleave=e=>{if(e.pointerType==='mouse'&&!svg.matches(':focus-visible'))selectPoint(last)}
  svg.onkeydown=e=>{
   const next={ArrowLeft:index-1,ArrowDown:index-1,ArrowRight:index+1,ArrowUp:index+1,Home:1,End:last}[e.key]
   if(Number.isInteger(next)){e.preventDefault();selectPoint(next)}
  }
 }
 function summary({stats:s,pace:p,goal,whole,partial}){
  const field=(name,key,value,max)=>`<label>${name}<input id="sn-${key}" type="number" min="1" max="${max}" required value="${value}"></label>`
  const target=whole?`<div class="sn-goal">${field('목표 득점','goals',goal?.goals??'',9999)}
    ${field('예정 경기','count',goal?.count??'',999)}
    <button id="sn-apply" data-season="apply">목표 적용</button></div>`:''
  const warning=partial?'지난 기록이 일부 빠졌을 수 있어 예상 득점과 잔여 페이스를 보류했습니다. 시즌 종료 시점의 저장본을 선택해 보세요.':
   whole&&goal&&!p?'경기 수가 설정을 초과했습니다. 예정 경기 수를 확인하세요.':''
  const lines=[
   ['전적',`<span class="gain">${s.win}승</span> ${s.draw}무 <span class="loss">${s.loss}패</span>`],['승률',percent(s.winRate)],
   ['득점 · 실점',`${s.goals} · ${s.against}`],['경기당 득실',`${dec(s.gf)} · ${dec(s.ga)}`],
   ['슈팅 · 유효',`${full(s.shots)} · ${full(s.target)}`],['결정적 기회',full(s.chances)],
   ['득점 전환율',percent(s.conversion)],['유효 슈팅률',percent(s.accuracy)]
  ]
  const race=p&&!partial?`<div class="sn-race"><span>달성률 <b>${percent(p.progress)}</b></span>
   <span>${p.left?'목표 페이스 대비':'목표 대비'} ${diff(p.gap)}골</span>
   <span>경기당 목표 <b>${dec(p.rate)}골</b></span>
   ${p.left?`<span>최종 예상 <b>${p.expected.toFixed(1)}골</b></span><span>남은 ${p.left}경기당 필요 <b>${dec(p.required)}골</b></span>`:''}</div>`:''
  return `<section class="sn-summary"><div class="sn-heading"><h2>${esc(state.league||'전체 대회')} <small>${s.n}경기${state.method?' · '+S.playLabels[state.method]:''}</small></h2>${target||'<small>한 시즌과 한 대회의 전체 경기를 선택하면 시즌 목표를 설정할 수 있습니다.</small>'}</div>
   ${warning?`<p class="sn-warn">${warning}</p>`:''}
   <div class="sn-summary-body"><figure></figure><dl>${lines.map(([k,v])=>`<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl></div>
   ${race}</section>`
 }
 function players(base){
  const names=new Map()
  for(const f of base)for(const p of f.lineup||[]){
   if(p.uid && !names.has(String(p.uid)))names.set(String(p.uid),p.name)
  }
  const options=[...names].sort((a,b)=>a[1].localeCompare(b[1],'ko'))
   .map(([id,name])=>[id,`${name} · ${id}`])
  if(!names.has(state.player))state.player=options[0]?.[0]||''
  if(!names.has(state.second)||state.second===state.player)state.second=''
  const label=(text,id)=>face({uid:Number(id),name:names.get(id)})+text
  return `<div class="sn-players">${select('player',label('선수',state.player),options)}
   ${select('second',label('함께 비교',state.second),[['','한 명만 비교'],...options.filter(([id])=>id!==state.player)])}</div>`
 }
 function table(label,heads,body){
  return `<div class="sn-scroll" tabindex="0" role="region" aria-label="${label}"><table>
    <thead><tr>${heads.map(h=>`<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table></div>`
 }
 function adjustmentNote(edits){
  const mentalities=['','극단적 수비형','수비형','신중형','균형형','지배형','공격형','극단적 공격형']
  return (edits||[]).map(c=>{
   const info=[c.changed==null?'팀 지침 비교 불가':c.changed?'팀 지침 변경':'팀 지침 동일']
   if(c.from!=null&&c.from!==c.to)info.push(`성향 ${mentalities[c.from]} → ${mentalities[c.to]}`)
   if(c.setting)info.push('추가 설정 변경')
   return `<p class="muted">${esc(c.at)} · 전술명 없는 설정 기록 · ${esc(info.join(' · '))}</p>`
  }).join('')
 }
 function intervalTable(report,highlight=''){
  if(report.reason)return `<p class="muted">전술별 집계 제외 · ${report.reason}</p>`
  if(!report.rows.length)return '<p class="muted">선택한 조건에 해당하는 구간이 없었습니다.</p>'
  const note=report.cut?`<p class="sn-warn">부분 판독 · ${report.cut.at} ${report.cut.reason} 이후 ${(report.cut.ticks/240).toFixed(1)}분은 전술별 집계에서 제외했습니다.</p>`:
   report.regular?`<p class="muted">선발 전술 기준 · 전후반 각 45분만 집계합니다. ${report.sameSlots===true?'선발과 종료 위치가 같아도 중간 전환 여부는 알 수 없습니다.':report.sameSlots===false?'종료 시 선발과 같은 11개 위치를 확인하지 못했습니다.':'전술 전환을 반영하지 않습니다.'}</p>`:''
  const rows=report.rows.map(r=>`<tr class="${highlight===r.key?'sn-used':''}">
   <td>${r.from} – ${r.to}</td><td>${esc(r.key)}</td><td>${r.score}</td>
   <td>${r.gf} – ${r.ga}</td><td>${r.shots} – ${r.allowed}</td><td>${r.chances} – ${r.conceded}</td></tr>`).join('')
  return `<div class="sn-interval">${note}${adjustmentNote(report.adjustments)}${table(report.regular?'정규시간 기록':'전술 사용 구간',['경기 시각',report.regular?'선발 전술':'사용 전술','시작 점수','구간 득실','슈팅','결정적 기회'],rows)}
   <p class="muted">${report.halfTimeSubs?`<b>하프타임 ${num(report.halfTimeSubs)}명 교체</b> · `:''}우리 팀 – 상대 팀 순서입니다. 세이브에 기록된 시각은 실제 조작 시각과 차이가 날 수 있습니다.</p></div>`
 }
 function intervals(all){
  const missing=all.filter(f=>S.playMode(f)==='instant')
  if(!missing.length&&state.basis==='missing')state.basis=''
  if(missing.length===all.length)state.basis='missing'
  const regular=!!state.basis
  const list=state.basis==='missing'?missing:all
  const report=S.byTactic(list,state.situation,state.scope,state.basis)
  groups=report.groups
  if(!groups.some(g=>g.key===state.group))state.group=''
  const total=state.totals
  const skipped=[...report.excluded].map(([why,n])=>why+' '+n+'경기').join(' · ')
  const options=missing.length===all.length?[]:[['','직접 진행 추정 · 전환 기록'],['regular','진행 방식별 선발 전술 · 정규시간']]
  if(missing.length)options.push(['missing',`즉석 결과 추정 · ${missing.length}경기`])
  const heading=`<div class="sn-heading sn-sample"><h3>${regular?'선발별 정규시간':'전술 사용 구간'} <small>${report.matches} / ${list.length}경기 집계</small></h3>
   ${select('basis','집계 기준',options)}
   ${regular?'':select('scope','사용 시점',[['','전체'],['opening','첫 전환 전'],['switched','전환 후']])}
   ${select('situation','점수 상황',[['','전체'],['nil','0–0'],['level','동점 (0–0 포함)'],['lead','리드'],['behind','열세']])}
   ${groups.length?`<div role="group" aria-label="전술 지표 단위">
    <button data-season="rates" id="sn-rates" aria-pressed="${!total}">90분당</button>
    <button data-season="totals" id="sn-totals" aria-pressed="${total}">합계</button></div>`:''}</div>`
  const absent=list.length-report.matches-[...report.excluded.values()].reduce((a,n)=>a+n,0)
  const coverage=(report.partial?`<p class="muted">전체 판독 ${report.matches-report.partial}경기 · 부분 판독 ${report.partial}경기 · 미확인 ${(report.unassigned/240).toFixed(1)}분 제외</p>`:'')+
   (skipped?`<p class="muted">제외 · ${skipped}${!regular&&missing.length?'　집계 기준에서 즉석 결과 추정 경기의 선발별 성적을 확인할 수 있습니다.':''}</p>`:'')+
   (absent?`<p class="muted">조건에 맞는 구간 없음 · ${absent}경기</p>`:'')
  if(!groups.length)return heading+coverage+empty(absent?'선택한 조건에 해당하는 구간이 없습니다.':regular?'전후반 시각과 경기 기록을 대조할 수 없습니다.':'전술 변경 기록과 경기 시계를 대조할 수 있는 경기가 없습니다.')
  const fmt=total?full:dec
  const rows=groups.map((g,i)=>{
   const s=total?g.total:g.per90
   return `<tr data-group-row><td><button data-season="group" id="sn-g${i}" data-i="${i}" aria-pressed="${g.key===state.group}" aria-controls="sn-review">${esc(g.tactic)} ${arrow}</button>${regular?`<small>${S.playLabels[g.method]}</small>`:''}</td>
    <td>${g.list.length}</td><td>${g.count}</td><td>${g.minutes.toFixed(1)}${g.minutes<90?' <small title="총 사용 시간 90분 미만">짧음</small>':''}</td>
    <td>${fmt(s.gf)}</td><td>${fmt(s.ga)}</td><td>${diff(s.gf-s.ga)}</td>
    <td>${fmt(s.shots)} · ${fmt(s.allowed)}</td><td>${fmt(s.chances)} · ${fmt(s.conceded)}</td></tr>`
  }).join('')
  if(regular)return heading+`<p class="muted">진행 방식과 선발 전술로 나누어 전후반 각 45분의 성적을 비교합니다. 추가시간과 연장전은 제외하며 경기 중 전술 전환은 반영하지 않습니다.</p>`+
   table(total?'선발별 합계':'선발별 90분당 기록',['선발 전술','경기','구간','시간(분)','득점','실점','득실차','슈팅 · 허용','결정적 기회 · 허용'],rows)+coverage
  return heading+table(total?'전술별 합계':'전술별 90분당 기록',
   ['사용 전술','경기','구간','시간(분)','득점','실점','득실차','슈팅 · 허용','결정적 기회 · 허용'],rows)+coverage+
   `<p class="muted">선발 기록으로 경기를 고른 뒤 저장된 전술명 변경 시각으로 나눕니다. ‘전환 후’에는 선발 전술로 돌아간 구간도 포함합니다. 추가시간을 포함하고 하프타임을 뺀 사용 시간으로 90분당 수치를 계산합니다.</p>
   <p class="muted">득점과 실점은 골 직전 점수에 포함합니다. ‘짧음’은 합산 90분 미만입니다. 전술을 선택하고 ‘기록 보기’를 열면 해당 구간을 확인할 수 있습니다.</p>`
 }
 function compare({list,base,pace,partial}){
  const mode=state.mode
  const nav=`<section class="sn-compare"><div class="tabs" role="group" aria-label="시즌 비교 기준">${Object.entries(tabs).filter(([k])=>k!=='interval'||!offline).map(([k,v])=>
   `<button id="sn-${k}Tab" data-season="tab" data-mode="${k}" aria-pressed="${mode===k}">${v}</button>`).join('')}</div>`
  if(mode==='interval')return nav+intervals(list)+'</section>'
  const isBand=mode==='band'
  const rate=pace&&!partial?pace.rate:null
  let picker=mode==='player'?players(base):''
  const baseline=S.summarize(base)
  if(mode==='method'){
   groups=S.group(list,S.playMode,Object.keys(S.playLabels)).filter(g=>g.list.length)
    .map(g=>({...g,label:S.playLabels[g.key]}))
  }else if(mode==='player'){
   const a=Number(state.player),b=Number(state.second)
   groups=b?S.group(list,f=>S.pair(f,a,b),['둘 다 출전','첫 번째만 출전','두 번째만 출전','둘 다 미출전']):
    S.group(list,f=>S.participation(f,a),['선발','교체 출전','미출전'])
  }else if(mode==='role'){
   const roles=unique(base.flatMap(f=>S.starters(f).map(p=>p.role)).filter(Boolean)).sort()
   if(!roles.includes(state.role))state.role=roles.includes('DLF')?'DLF':roles[0]||''
   picker=roles.length?`<div class="sn-players">${select('role','선발 역할',roles.map(k=>[k,k]))}</div>`:''
   groups=S.byRole(list,state.role)
  }else if(mode==='attack')groups=S.group(list,f=>S.attack(f,baseline))
  else groups=S.group(list,S[mode],isBand?['0~2골','3~4골','5골 이상']:[])
  if(!groups.some(g=>g.key===state.group&&g.list.length))state.group=''
  const heads=isBand?['득점 구간','경기','득점','실점','슈팅','유효 슈팅','결정적 기회','전환율',...(rate?['목표 대비']:[])]:
    [tabs[mode],'경기','승률','득점/경기','실점/경기','슈팅/경기','결정적 기회/경기','전환율']
  const rows=groups.map(({key,label,stats:s},i)=>{
   const values=isBand?[full(s.goals),full(s.against),full(s.shots),full(s.target),full(s.chances),percent(s.conversion),
    ...(rate?[s.n?diff(s.goals-s.n*rate):'—']:[])]:[percent(s.winRate),dec(s.gf),dec(s.ga),dec(s.spg),dec(s.cpg),percent(s.conversion)]
   return `<tr data-group-row><td><button data-season="group" id="sn-g${i}" data-i="${i}" aria-pressed="${key===state.group}" aria-controls="sn-review" ${s.n?'':'disabled'}>${esc(label||key)} ${arrow}</button></td>
    <td>${s.n}</td>${values.map(v=>`<td>${v}</td>`).join('')}</tr>`
  }).join('')
  const notes={band:'경기당 득점으로 분류합니다. 전환율은 득점 ÷ 슈팅입니다.',
   method:'전반·경기 종료 명단이 남으면 직접 진행, 명령과 종료 명단이 없고 별도 종료 형식이 확인되면 즉석 결과로 추정합니다. 두 조건에 맞지 않으면 미확인으로 둡니다. 최종 성적에는 추가시간이 포함됩니다.',
   attack:`장소·전술 필터 전 ${baseline.n}경기의 경기당 슈팅 ${dec(baseline.spg)}회와 전체 전환율 ${percent(baseline.conversion)}를 기준으로 나눕니다.`,
   role:'저장된 프리셋과 선발 위치가 일치한 경기만 배정합니다. 같은 역할이 여러 명이면 조합으로 표시합니다. 해당 역할이 없거나 자료가 부족한 경기는 배정 미확인입니다.',
   player:'미출전은 대기만 한 선수와 경기 명단 밖의 선수를 포함합니다. 두 명 비교는 교체도 출전으로 셉니다.',
   shape:'상대 선발 배치 기준입니다. 포메이션 숫자는 수비 · 윙백/수비형 미드필더 · 중원 · 공격형 미드필더 · 공격 순입니다.',
   preset:'저장된 선발 프리셋별 최종 결과입니다. 경기 중 전술 사용 시간은 반영하지 않습니다.'}
  return `${nav}
   ${picker}${table(tabs[mode]+' 비교',heads,rows)}
   <p class="muted">${notes[mode]} 항목을 선택하면 아래 경기 목록을 좁힙니다.</p></section>`
 }
 function review(list){
  const selected=groups.find(g=>g.key===state.group)
  const filtered=state.mode==='interval'
  const included=filtered?new Set(groups.flatMap(g=>g.list)):null
  const sample=selected?.list||(filtered?list.filter(f=>included.has(f)):list)
  const all=S.review(sample,{sort:state.sort})
  const blank=all.filter(r=>r.early.gf===0)
  reviews=state.blank?blank:all
  const unknown=all.filter(r=>r.early.gf==null).length
  const describe=c=>`${esc(c.at||c.minute+(c.added?'+'+c.added:'')+'′')} ${esc(c.tactic||c.shape?.name)}`
  const rows=reviews.map(({f,early:e},i)=>{
   const first=e.gf==null?'—':`${e.gf} – ${e.ga}`
   const attacks=e.attackers.map(p=>`${p.role} ${esc(p.name)} <b>${p.shots}</b>`).join(' · ')
   const changes=e.before.map(describe).join(' / ')
   const timeline=f.formations?.[f.us]
   const segment=state.mode==='interval'?S.segments(f,state.situation,state.scope,state.basis):null
   const evidence=' · '+S.playLabels[S.playMode(f)]+(segment?.cut?' · 부분 판독':'')+
    (timeline?.team_orders?.some(c=>!c.named)?' · 전술명 없는 설정':'')
   const ratio=team(f).shots?percent(team(f).score*100/team(f).shots):'—'
   return `<tr><td><button id="sn-m${i}" data-season="match" data-i="${i}" data-key="${esc(A.key(f))}">
    ${outcome(f)}<span>${esc(opponent(f).name)}<small>${fmtDate(f.date)} · ${versus(f)}${evidence}</small></span>${arrow}</button></td>
    <td>${first}</td><td>${num(e.shots)} · ${num(e.allowed)}</td><td>${team(f).score} – ${opponent(f).score}</td>
    <td>${team(f).shots} · ${num(team(f).on_target)}</td><td>${num(team(f).detail?.clear_cut_chances)}</td><td>${ratio}</td>
    <td><button data-season="expand" id="sn-expand${i}" data-i="${i}" aria-controls="sn-record${i}" aria-expanded="false">기록 보기</button></td></tr>
    <tr class="sn-record" id="sn-record${i}" hidden><td colspan="8"><b>${esc(f.competition)}</b> · ${esc(S.preset(f))} · 상대 ${esc(S.shape(f))}<br>
     30분까지 선발 공격진 슈팅 · ${attacks||'—'}<br>30분까지 전환 · ${changes||'—'}　 다음 전환 · ${e.next?describe(e.next):'—'}
     ${segment?intervalTable(segment,selected?.tactic):''}</td></tr>`
  }).join('')
  return `<section id="sn-review"><div class="sn-heading"><h3>${esc(selected?.label||selected?.tactic||state.group||'전체')} <small>${reviews.length}경기${selected?.method?' · '+S.playLabels[selected.method]:''}</small></h3>
    ${state.group?'<button data-season="all" id="sn-all">선택 해제</button>':''}
    <button id="sn-blank" data-season="blank" aria-pressed="${state.blank}">30분 무득점 · ${blank.length}경기</button>
    ${select('sort','정렬',[['date','최신 경기순'],['few','30분 슈팅 적은 순'],['many','30분 슈팅 많은 순'],['low','전체 전환율 낮은 순'],['goals','최종 득점 낮은 순']])}</div>
   ${rows?table('경기별 30분과 최종 기록',['상대 · 경기 분석','30분 득실','30분 슈팅 · 허용','최종 득실','전체 슈팅 · 유효','결정적 기회','전환율','공격진 · 전환'],rows):empty('조건에 맞는 경기가 없습니다.')}
   <p class="muted">득실은 우리 팀 기준입니다. 30분 무득점에는 상대가 앞선 경기도 포함합니다.${unknown?` 기록 미확인 ${unknown}경기는 무득점 판정에서 제외했습니다.`:''} — 표시는 확인할 수 없는 기록입니다.</p></section>`
 }
 function expand(b){
  const row=$(b.getAttribute('aria-controls'))
  row.hidden=!row.hidden
  b.setAttribute('aria-expanded',String(!row.hidden))
  b.textContent=row.hidden?'기록 보기':'기록 닫기'
 }
 function remember(){
  return {top:$('page').scrollTop,y:window.scrollY,left:[...document.querySelectorAll('.sn-scroll')].map(n=>n.scrollLeft),
   focus:document.activeElement?.id,open:[...document.querySelectorAll('#sn-review [aria-expanded=true]')].map(d=>d.closest('tr').querySelector('button').dataset.key)}
 }
 function paint(){
  if(page!=='season')return
  const root=$('page'),s=active()
  const pos=returnPoint||remember()
  returnPoint=null
  let content=header(s)
  const history=s?.history
  let ctx
  if(history?.warning)content+=`<p class="sn-warn">${esc(history.warning)}</p>`
  if(history?.matches?.length){
   ctx=scope(s)
   if(!manual&&Number(state.start)===7)content+=Stands.award(s,state.year)
   content+=ctx.controls
   content+=ctx.list.length?summary(ctx)+compare(ctx)+review(ctx.list):empty('선택한 장소·전술·진행 방식에 맞는 경기가 없습니다.')
  }else if(pending==='preview')content+=empty('저장본의 경기 기록을 읽고 있습니다.')
  else content+=`<div class="empty">조회할 경기 기록이 없습니다.${bridge()?' 다른 저장본을 선택하거나 연결 상태를 확인하세요.':''}${checkSource}</div>`
  root.innerHTML=`<div class="sn-wrap">${content}</div>`
  if(ctx?.list.length)graph(root.querySelector('.sn-summary-body figure'),ctx)
  if(ctx)RecordsView.season(root.querySelector('.sn-summary'),history.matches,ctx.list,state)
  const buttons=[...root.querySelectorAll('[data-key]')]
  for(const b of buttons)if(pos.open.includes(b.dataset.key))expand($('sn-expand'+b.dataset.i))
  root.querySelectorAll('.sn-scroll').forEach((n,i)=>n.scrollLeft=pos.left[i]||0)
  root.scrollTop=pos.top
  if(narrow.matches)window.scrollTo(0,pos.y)
  const control=pos.key?buttons.find(b=>b.dataset.key===pos.key):$(pos.focus)
  if(control&&root.contains(control))control.focus({preventScroll:true})
  status()
 }
 function open(){
  if(!listed&&!pending&&!manual)send('list')
  paint()
 }
 function change(el){
  const key=el.dataset.filter
  if(!key)return
  if(key==='file'){
   request=++sequence
   pending='';error=''
   manual=el.value
   preview=null
   reset()
   if(manual)send('preview')
  }else{
   state[key]=key==='start'?Number(el.value):el.value
   if(key==='start')state.year=''
   if(['year','start'].includes(key))state.league=state.year==='all'?'':null
   if(['year','start','league'].includes(key))state.tactic=''
   if(['year','start','league','method','venue','tactic'].includes(key)&&state.basis==='missing')state.basis=''
   if(key!=='sort')state.group=''
  }
  paint()
 }
 function click(b){
  const {season:action,i,mode}=b.dataset
  switch(action){
   case 'filters':
    filtersOpen=!filtersOpen
    b.setAttribute('aria-expanded',String(filtersOpen))
    return
   case 'expand':return expand(b)
   case 'match':{
    const f=reviews[i].f
    returnPoint={...remember(),key:A.key(f)}
    return openSeasonMatch(f,preview)
   }
   case 'refresh':
    if(manual)preview=null
    send(manual?'preview':'list')
    break
   case 'apply':{
    const g=$('sn-goals'),n=$('sn-count')
    if(!g.reportValidity()||!n.reportValidity())return
    settings.set(targetKey,{goals:g.valueAsNumber,count:n.valueAsNumber})
    if(bridge()){
     goalRequest=++sequence
     bridge().postMessage({season:'goal',id:goalRequest,key:targetKey,target:[g.valueAsNumber,n.valueAsNumber]})
    }
    break
   }
   case 'clear':reset();break
   case 'tab':state.mode=mode;state.group='';break
   case 'rates':case 'totals':state.totals=action==='totals';break
   case 'group':state.group=state.group===groups[i].key?'':groups[i].key;break
   case 'all':state.group='';break
   case 'blank':state.blank=!state.blank;break
  }
  paint()
  if(action==='group'&&state.group){
   $('sn-review').scrollIntoView({block:'start'})
   $('sn-all').focus({preventScroll:true})
  }
  if(action==='all')focusControl($('sn-blank'))
 }
 return {open,receive,change,click,source,intervalTable,startMonth:()=>state.start,update:()=>{if(!manual)paint()}}
})()
