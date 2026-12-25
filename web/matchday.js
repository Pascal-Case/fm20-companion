'use strict'

// Opening an edition takes a snapshot. Changing stations does not move the
// match selection, filters or scroll position in the underlying dashboard.
const Matchday=(()=>{
 const box=document.getElementById('matchday'),body=document.getElementById('mdBody')
 const tabs=[...box.querySelectorAll('[data-edition]')]
 const get=id=>box.querySelector('#'+id)
 const reduced=matchMedia('(prefers-reduced-motion:reduce)')
 const icon=d=>`<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`
 const left=icon('m15 5-7 7 7 7'),right=icon('m9 5 7 7-7 7')
 const flip=icon('M3 8h13l-4-4m9 12H8l4 4M3 8v6m18 2v-6')
 const val=n=>Number.isFinite(n)?n:'—'
 const board=f=>f.sides.map(s=>val(s.score)).join(' – ')
 const mark=(f,i)=>badge('clubs',f.sides[i].club_uid,i)
 let fixture,route,profile,opener,dispose,section,cardIndex

 function open(f,list,p,button){
  if(box.open || (!f&&!p))return
  fixture=f
  route=A.seasonRoute(list)
  profile=p
  cardIndex=0
  button.focus({preventScroll:true})
  opener=currentControl()
  for(const b of tabs)b.disabled=!f && b.dataset.edition!=='cards'
  box.showModal()
  show(p?'cards':'paper')
  tabs.find(b=>b.dataset.edition===section).focus({preventScroll:true})
 }
 function show(name){
  dispose?.()
  dispose=null
  section=name
  for(const b of tabs)b.setAttribute('aria-pressed',String(b.dataset.edition===name))
  box.dataset.view=name
  body.scrollTop=0
  if(name==='paper')paper()
  if(name==='cards')cards()
  if(name==='route')map()
  if(name==='news')news()
 }
 for(const b of tabs)b.onclick=()=>show(b.dataset.edition)
 // A native close event is queued. Finish synchronously so it cannot erase a
 // newly opened edition or strand focus when the dashboard has refreshed.
 function close(){
  dispose?.()
  dispose=null
  box.close()
  body.replaceChildren()
  const target=opener && document.querySelector(opener)
  fixture=route=profile=opener=null
  focusControl(target||document.getElementById('profileName')||document.getElementById('latest')||document.getElementById('checkSource'))
 }
 get('mdClose').onclick=close
 box.addEventListener('cancel',e=>{e.preventDefault();close()})

 function paper(){
  const f=fixture,story=A.matchStory(f)
  const sheet=i=>{
   const club=f.sides[i],copy=story.editions[i]
   const tally=val(club.score)+'골 · '+val(f.sides[1-i].score)+'실점'
   const rows=story.stats.map(({name,values})=>`<div><b>${val(values[0])}</b>${name}<b>${val(values[1])}</b></div>`).join('')
   const side=n=>`<div>${mark(f,n)}<b>${esc(f.sides[n].name)}</b></div>`
   return `<article class="md-sheet">
    <div class="md-dateline"><span>${story.issue?fmtDate(story.issue)+' 발행':'경기 특보'}</span><strong>${esc(f.competition)}</strong><span>경기 특보</span></div>
    <div class="md-mast" lang="en">The Matchday</div>
    <div class="md-edition"><b>${esc(club.name)} 판</b><span>${i?'원정':'홈'} · ${i===f.us?'우리 팀':'상대 팀'}</span></div>
    <h2 class="${copy.headline.length>22?'md-long-head':''}">${esc(copy.headline)}</h2>
    <div class="md-blockscore">${side(0)}<strong aria-label="홈 ${val(f.sides[0].score)} 대 원정 ${val(f.sides[1].score)}">${board(f)}</strong>${side(1)}</div>
    <div class="md-columns">
     <div><h3>${story.swing?'승부의 순간':'경기 결산'}</h3><p>${esc(copy.detail)}</p></div>
     <div><h3>${tally}</h3><p>${esc(club.name)}의 기록은 ${esc(copy.numbers)}.</p></div>
     <div class="md-print-stats">${rows}</div>
    </div>
    ${i===f.us?Stands.paper(f):''}
    <div class="md-imprint"><span>경기일 ${fmtDate(f.date)}</span><span>저장 경기 기록으로 만든 가상 신문</span></div>
   </article>`
  }
  body.innerHTML=`<div class="md-tool"><span id="mdPaperState" aria-live="polite"></span>
    <button id="mdFlip"></button></div>
    <div class="md-leaf"><div class="md-press">${sheet(f.us)}${sheet(1-f.us)}</div></div>`
  loadBadges(body)
  const page=body.querySelector('.md-press'),button=get('mdFlip')
  let reverse=false
  function update(){
   page.classList.toggle('md-back',reverse)
   page.children[0].inert=reverse
   page.children[1].inert=!reverse
   get('mdPaperState').textContent=f.sides[reverse?1-f.us:f.us].name+' 판'
   button.innerHTML=flip+(reverse?'우리 팀판 보기':'상대 팀판 보기')
  }
  button.onclick=()=>{reverse=!reverse;update()}
  update()
 }

 // The emblem and match role are real; the fabric and foil are original artwork.
 function jersey(role){
  return `<svg class="md-jersey" aria-hidden="true" viewBox="0 0 240 190">
    <defs>
     <linearGradient id="kitInk" x2=".84" y2="1"><stop stop-color="var(--foil)"/><stop offset=".32" stop-color="#173954"/><stop offset=".78" stop-color="#091630"/><stop offset="1" stop-color="var(--foil)"/></linearGradient>
     <pattern id="kitThread" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(32)"><path d="M0 0V7" stroke="#fff" stroke-opacity=".15" stroke-width="2"/></pattern>
     <path id="kitCut" d="M86 10Q120 49 154 10L203 28L232 78L192 101L179 83L182 173Q120 184 58 173L61 83L48 101L8 78L37 28Z"/>
    </defs>
    <use href="#kitCut" fill="url(#kitInk)" stroke="#e9faff" stroke-width="2"/>
    <use href="#kitCut" fill="url(#kitThread)"/>
    <path d="M86 10Q120 49 154 10L147 6Q120 21 93 6Z" fill="#091732" stroke="var(--foil)" stroke-width="4"/>
    <path d="M86 13 44 30 25 61 M154 13 196 30 215 61M13 72 51 94M227 72 189 94" stroke="var(--foil)" stroke-width="5" fill="none"/>
    <path d="M61 83 45 32M179 83 195 32M62 160Q120 172 178 160" fill="none" stroke="#fff" opacity=".4"/>
    <path d="m60 49 60 26 60-26v15l-60 25-60-25Z" fill="var(--foil)" opacity=".78"/>
    <text x="120" y="137" text-anchor="middle" font-size="45" font-weight="900" fill="white">${esc(role)}</text>
   </svg>`
 }

 function cards(){
  const f=fixture
  const choices=(f?.lineup||[]).map(a=>({name:a.name,a}))
  if(profile){
   const i=choices.findIndex(x=>profile.uid!=null && profile.uid===x.a.uid)
   if(i<0)choices.unshift({name:profile.name,a:null})
   else choices.unshift(...choices.splice(i,1))
  }
  if(!profile)choices.sort((x,y)=>Number(y.a.played)-Number(x.a.played)||
   (y.a.goals||0)-(x.a.goals||0)||(y.a.assists||0)-(x.a.assists||0))
  if(!choices.length){
   body.innerHTML='<p class="md-empty">이 경기의 선수 명단을 확인할 수 없습니다.</p>'
   return
  }
  body.innerHTML=`<div class="md-collection">
    <div class="md-picker">
     <button id="mdPrev" aria-label="이전 선수">${left}</button>
     <select id="mdPlayer" aria-label="카드 선수">${choices.map(({name,a},i)=>`<option value="${i}">${esc(name)} · ${position(a)}</option>`).join('')}</select>
     <button id="mdNext" aria-label="다음 선수">${right}</button>
    </div>
    <button id="mdCard" aria-label="선수 카드 뒤집기" aria-pressed="false"><span class="md-tilt"></span></button>
    <p class="md-hint"><span class="md-motion-hint">마우스로 기울이기 · </span>눌러서 뒤집기${choices.length>1?' · ← → 선수 변경':''}</p>
   </div>`
  const select=get('mdPlayer'),card=get('mdCard'),tilt=card.firstElementChild
  get('mdNext').disabled=get('mdPrev').disabled=choices.length===1
  select.selectedIndex=cardIndex
  const render=()=>{
   cardIndex=select.selectedIndex
   const {name,a}=choices[cardIndex]
   const played=a?.played
   const role=played?(a.starting_role||a.last_role):null
   const roleLabel=typeof role==='string' && role.length<=4?role:'MD'
   const stat=n=>played?val(n):'—'
   const nameSize=name.length>26?'short':name.length>16?'mid':''
   const tag=!f?'선수단':!a?'명단 미확인':!played?'미출전':a.goals>3?a.goals+'골':a.goals===3?'해트트릭':a.goals>0?'득점':a.assists>0?'도움':position(a)
   const stats=[['골',stat(a?.goals)],['도움',stat(a?.assists)],['슈팅',stat(a?.shots)]]
   const rows=[['출전',position(a)],['위치',role||'—'],['유효 슈팅',stat(a?.on_target)],['패스 성공 / 시도',played?val(a.completed)+' / '+val(a.passes):'—'],
    ['당시 체/경',played?pct(a.condition):'—']]
   if(!a && profile)rows.splice(1,4,['현재 포지션',profile.position||'—'],['저장 시점 CA',val(profile.ca)],['저장 시점 PA',val(profile.pa)])
   const club=f && a?mark(f,f.us):''
   const line=f?fmtDate(f.date)+' · '+esc(A.opponent(f).name):'현재 선수단'
   tilt.dataset.finish=played && a.goals?'gold':played && a.assists?'blue':'mint'
   tilt.innerHTML=`<span class="md-flipper">
    <span class="md-plastic">
      <span class="md-collect-head"><b>${tag}</b>${club}</span>
      ${face(a||profile,true)}${jersey(roleLabel)}
      <strong class="md-collect-name ${nameSize}">${esc(name)}</strong>
      <span class="md-collect-line" title="${line}">${line}</span>
      <span class="md-card-stats">${stats.map(([k,v])=>`<span>${k}<b>${v}</b></span>`).join('')}</span>
    </span>
    <span class="md-plastic md-verso">
      <b class="${nameSize}">${esc(name)}</b>
      <span>${f?esc(f.competition):'선수단'}</span>
      <strong>${f?board(f):'FM20'}</strong>
      <span>${f?esc(f.sides.map(s=>s.name).join(' · ')):line}</span>
      ${rows.map(([k,v])=>`<span class="md-etch">${k} <b>${esc(v)}</b></span>`).join('')}
    </span>
   </span>`
   card.setAttribute('aria-pressed','false')
   card.setAttribute('aria-label',name+' · '+tag+' · '+stats.map(s=>s.join(' ')).join(' · ')+' · 뒷면 보기')
   loadBadges(tilt)
  }
  render()
  select.onchange=render
  function cycle(n){
   select.selectedIndex=(select.selectedIndex+n+choices.length)%choices.length
   render()
  }
  get('mdPrev').onclick=()=>cycle(-1)
  get('mdNext').onclick=()=>cycle(1)
  card.onclick=()=>{
   const back=card.getAttribute('aria-pressed')==='false'
   card.setAttribute('aria-pressed',String(back))
   const face=tilt.querySelectorAll('.md-plastic')[+back]
   card.setAttribute('aria-label',face.textContent.trim().replace(/\s+/g,' ')+(back?' · 앞면 보기':' · 뒷면 보기'))
  }
  card.onkeydown=e=>{
   if(e.key==='ArrowRight'||e.key==='ArrowLeft'){e.preventDefault();cycle(e.key==='ArrowRight'?1:-1)}
  }
  let frame=null,point
  function shine(){
   frame=null
   const r=card.getBoundingClientRect()
   const x=(point.clientX-r.left)/r.width,y=(point.clientY-r.top)/r.height
   tilt.style.transform=`rotateX(${(0.5-y)*21}deg) rotateY(${(x-0.5)*30}deg)`
   tilt.style.setProperty('--spot',`${x*100}% ${y*100}%`)
   tilt.style.setProperty('--glint',`${(1-x)*100}% ${y*100}%`)
  }
  function rest(){
   cancelAnimationFrame(frame)
   frame=null
   tilt.removeAttribute('style')
  }
  card.onpointermove=e=>{
   if(reduced.matches || e.pointerType==='touch')return
   point=e
   if(frame===null)frame=requestAnimationFrame(shine)
  }
  card.onpointerleave=card.onpointercancel=rest
  reduced.addEventListener('change',rest)
  dispose=()=>{rest();reduced.removeEventListener('change',rest)}
 }

 function map(){
  const {stops,lines,best}=route
  let selected=stops.findIndex(s=>s.game===fixture)
  if(selected<0){body.innerHTML='<p class="md-empty">저장된 경기 기록이 없습니다.</p>';return}
  const palette=['#64e3bc','#ffc55c','#89acff','#f387b4','#bea6ff','#64d3ff','#ff906a']
  const color=i=>palette[i%palette.length]
  // Rails run only between that competition's first and last fixtures.
  const routes=lines.map((_,n)=>({
   first:stops.findIndex(s=>s.line===n),last:stops.findLastIndex(s=>s.line===n)
  }))
  const losses=stops.filter(s=>s.result==='패').length
  const w=Math.min(178,Math.max(75,lines.length*21))
  const x=i=>12+(w-24)*i/Math.max(lines.length-1,1)
  const track=(s,i)=>{
   const rails=routes.map(({first,last},j)=>i<first||i>last?'':`<path d="M${x(j)} ${first===i?28:-1}V${last===i?28:57}" stroke="${color(j)}" stroke-width="5"/>`).join('')
   const prev=x(stops[i-1]?.line??s.line),here=x(s.line),next=x(stops[i+1]?.line??s.line)
   const trace=`M${(prev+here)/2} 0 Q${here} 12 ${here} 28 T${(here+next)/2} 56`
   return `<span class="md-track" style="--station:${100*here/w}%"><svg aria-hidden="true" preserveAspectRatio="none" viewBox="0 0 ${w} 56">
     <g opacity=".49">${rails}</g>
     <path d="${trace}" stroke="#112339" fill="none" stroke-width="9"/>
     <path d="${trace}" stroke="${color(s.line)}" fill="none" stroke-width="5"/>
   </svg><i class="md-stop-dot"></i></span>`
  }
  body.innerHTML=`<div class="md-map" style="--rail-width:${w}px">
    <div class="md-map-tools">
     <strong>저장된 ${stops.length}경기</strong>
     <select id="mdLine" aria-label="대회 노선">${lines.map((v,i)=>`<option value="${i}">${esc(v)}</option>`).join('')}</select>
     <button id="mdRide" title="선택한 대회의 다음 경기로 이동합니다. 마지막 경기 다음은 첫 경기입니다.">대회 내 다음 역 ${right}</button>
     <button id="mdBest" ${best<0||stops[best].run<2?'disabled':''}>최장 연승</button>
     <button id="mdLoss">다음 패배</button>
    </div>
    <div id="mdStops" role="group" aria-label="경기 순서, 위아래 방향키로 이동">${stops.map((s,i)=>{
      const f=s.game
      return `<button class="md-stop" data-stop="${i}" style="--line:${color(s.line)}" tabindex="-1">
        <time datetime="${esc(f.date)}">${fmtDate(f.date).slice(0,4)}<br>${fmtDate(f.date).slice(5)}</time>
        ${track(s,i)}
        <span><b>${esc(A.opponent(f).name)}</b><small>${s.run>1?s.run+'연승 · ':''}${esc(f.competition)}</small></span>
        <strong>${board(f)}</strong><em data-wdl="${s.result}">${s.result}</em></button>`
    }).join('')}</div>
    <div id="mdTicket" aria-live="polite"></div>
   </div>`
  const list=get('mdStops'),line=get('mdLine'),ticket=get('mdTicket')
  function reveal(keyboard){
   const active=list.children[selected]
   const top=active.getBoundingClientRect().top-list.getBoundingClientRect().top
   if(!keyboard || top<0 || top+active.offsetHeight>list.clientHeight)
    list.scrollTop+=top-(list.clientHeight-active.offsetHeight)/2
  }
  function visit(i,focus=false){
   const stop=stops[i]
   if(!stop)return
   if(fixture!==stop.game){
    profile=null
    cardIndex=0
   }
   fixture=stop.game
   const f=fixture
   const old=list.children[selected],active=list.children[i]
   old.tabIndex=-1
   old.setAttribute('aria-pressed','false')
   selected=i
   active.tabIndex=0
   active.setAttribute('aria-pressed','true')
   line.value=stop.line
   const {first,last}=routes[stop.line]
   get('mdRide').disabled=first===last
   get('mdLoss').disabled=losses===(stop.result==='패'?1:0)
   if(focus)active.focus({preventScroll:true})
   const streak=stop.ambiguous?'같은 날 순서 미확인':stop.run>=2?stop.run+'연승':stop.result==='무'?'무승부':stop.result==='패'?'패배':'승리'
   ticket.style.setProperty('--line',color(stop.line))
   ticket.innerHTML=`<div class="md-ticket-face">
     <div><b>${String(i+1).padStart(2,'0')}</b> ${esc(f.competition)}</div>
     <time>${fmtDate(f.date)} · ${versus(f)} · ${streak}</time>
     <strong>${mark(f,0)}${board(f)}${mark(f,1)}</strong>
     <p>${esc(f.sides[0].name)} · ${esc(f.sides[1].name)}</p>
     <footer>${esc(A.matchStory(f).editions[f.us].headline)}</footer>
   </div>
   <div class="md-visit"><button id="mdRead">신문 보기</button><button id="mdWatch">뉴스 보기 ${right}</button></div>`
   loadBadges(ticket)
   reveal(focus)
   get('mdRead').onclick=()=>{show('paper');tabs[0].focus()}
   get('mdWatch').onclick=()=>{show('news');tabs[3].focus()}
  }
  list.onclick=e=>{const b=e.target.closest('[data-stop]');if(b)visit(+b.dataset.stop)}
  list.onkeydown=e=>{
   const i=({ArrowUp:selected-1,ArrowDown:selected+1,Home:0,End:stops.length-1})[e.key]
   if(i!=null){e.preventDefault();visit(i,true)}
  }
  function ahead(predicate){
   for(let n=1;n<=stops.length;n++){
    const i=(selected+n)%stops.length
    if(predicate(stops[i])){visit(i);return}
   }
  }
  get('mdRide').onclick=line.onchange=()=>ahead(s=>s.line===+line.value)
  get('mdBest').onclick=()=>visit(best)
  get('mdLoss').onclick=()=>ahead(s=>s.result==='패')
  visit(selected)
  const observer=new ResizeObserver(()=>reveal(false))
  observer.observe(list)
  dispose=()=>observer.disconnect()
 }

 function news(){
  const f=fixture,{swing,metric,time,editions}=A.matchStory(f)
  const teamBlock=i=>`<div class="md-tv-team">${mark(f,i)}<b>${esc(f.sides[i].name)}</b></div>`
  const moment=swing?.goals.length===1?(swing.goals[0].scorer||'선수 미확인'):null
  const noGoals=!f.sides.some(s=>s.score)
  const title=swing?swing.label:noGoals?'무득점 무승부':'최종 점수'
  const club=swing?.side==null?'':esc(f.sides[swing.side].name)
  const max=Math.max(...metric.values.filter(Number.isFinite),1)
  const stages=[
   [0,'대결',`<div class="md-duel">${teamBlock(0)}<strong>VS</strong>${teamBlock(1)}</div>`,esc(f.competition)+' · '+fmtDate(f.date)],
   [1900,'승부처',`<div class="md-moment"><strong>${time||board(f)}</strong><b>${title}</b></div>`,
    moment?club+' · '+esc(moment):swing?'같은 시각에 기록된 득점':noGoals?'양 팀 모두 득점 없이 종료':'득점 시각 미확인'],
   [4600,'기록',`<div class="md-tv-stat">${metric.values.map((v,i)=>`<div>
    <span>${esc(f.sides[i].name)}</span><b>${val(v)}</b>
    <i style="--bar:${Number.isFinite(v)?100*v/max:0}%"></i></div>`).join('')}</div>`,metric.name+' · 홈과 원정 비교'],
   [7400,'결과',`<div class="md-duel md-ft">${teamBlock(0)}<strong>${board(f)}</strong>${teamBlock(1)}</div>`,esc(f.sides[f.us].name)+' · '+esc(editions[f.us].headline)]
  ]
  body.innerHTML=`<div class="md-broadcast">
   <div class="md-screen" aria-live="polite" aria-atomic="true">
    <div class="md-station"><b>MD<span>10</span></b><span>경기 요약</span></div>
    <span class="md-tv-date">${fmtDate(f.date)}</span>
    ${stages.map((s,i)=>`<div class="md-cut" hidden>
     <div class="md-stage">${s[2]}</div><div class="md-banner"><b>0${i+1} / ${s[1]}</b><span>${s[3]}</span></div>
    </div>`).join('')}
   </div>
   <div class="md-player"><button id="mdPlay"></button>
    <input type="range" id="mdSeek" aria-label="뉴스 재생 위치" min="0" max="10000" step="100" value="0">
    <span id="mdTime"></span></div>
   <div class="md-chapters">${stages.map((s,i)=>`<button data-cut="${i}">0${i+1} ${s[1]}</button>`).join('')}</div>
  </div>`
  loadBadges(body)
  const play=get('mdPlay'),slider=get('mdSeek'),stamp=get('mdTime')
  const cuts=body.querySelectorAll('.md-cut'),chapters=body.querySelectorAll('[data-cut]')
  let index=-1,t=0,id=null,origin
  function paint(ms){
   t=Math.max(0,Math.min(10000,ms))
   const next=stages.findLastIndex(s=>t>=s[0])
   if(next!==index){
    index=next
    cuts.forEach((c,i)=>{c.hidden=i!==index;chapters[i].setAttribute('aria-pressed',String(i===index))})
   }
   const time=(Math.floor(t/100)/10).toFixed(1)
   if(slider.valueAsNumber!==Math.floor(t/100)*100)slider.value=Math.floor(t/100)*100
   const label=time+' / 10초'
   if(stamp.textContent!==label){
    stamp.textContent=label
    slider.setAttribute('aria-valuetext',stages[index][1]+' '+label)
   }
  }
  function label(){
   play.textContent=id!=null?'일시정지':t>=10000?'다시 보기':'재생'
  }
  function pause(){
   cancelAnimationFrame(id)
   id=null
   label()
  }
  function tick(now){
   paint(now-origin)
   if(t===10000)pause()
   else id=requestAnimationFrame(tick)
  }
  function start(){
   if(t>=10000)paint(0)
   origin=performance.now()-t
   id=requestAnimationFrame(tick)
   label()
  }
  function seek(ms){paint(ms);pause()}
  function hide(){if(document.hidden)pause()}
  chapters.forEach((b,i)=>b.onclick=()=>seek(stages[i][0]))
  slider.onpointerdown=pause
  slider.oninput=()=>seek(slider.valueAsNumber)
  play.onclick=()=>id==null?start():pause()
  document.addEventListener('visibilitychange',hide)
  reduced.addEventListener('change',pause)
  dispose=()=>{
   cancelAnimationFrame(id)
   document.removeEventListener('visibilitychange',hide)
   reduced.removeEventListener('change',pause)
  }
  paint(0)
  if(!reduced.matches&&!document.hidden)start()
  else label()
 }
 return {open}
})()
