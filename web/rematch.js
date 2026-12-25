'use strict'

// The dashboard keeps its current fixture and filtered averages underneath.
const Rematch=(()=>{
 let session=null
 function entry(pair){
  if(!pair.previous)return `<small class="rm-reason">${esc(pair.reason)}</small>`
  return `<button id="openRematch">지난 맞대결 <time>${fmtDate(pair.previous.date)}</time>${arrow}</button>`
 }
 function meeting(f,i){
  return `<button data-meeting="${i}" aria-pressed="${i===1}">
   <span class="rm-heading"><b>${i?'이번 경기':'직전 맞대결'}</b><span>${versus(f)} ${outcome(f)}</span></span>
   <small>${fmtDate(f.date)} · ${esc(f.competition)}</small>
   <span class="rm-score"><span>${esc(f.sides[0].name)}</span>${score(f)}<span>${esc(f.sides[1].name)}</span></span>
  </button>`
 }
 function stats(rows){
  const cell=(n,rate)=>rate?pct(n):num(n)
  return `<table class="rm-stats" aria-label="우리 팀 경기 지표">
   <thead><tr><th scope="col">팀 지표</th><th scope="col">직전</th><th scope="col">이번</th><th scope="col">차이</th></tr></thead>
   <tbody>${rows.map(({label,before,after,change,rate,against})=>`<tr>
     <th scope="row">${label}</th><td>${cell(before,rate)}</td><td>${cell(after,rate)}</td>
     <td class="${metricTone(change,against)}">${signed(change)}${rate && change!=null?'%p':''}</td>
   </tr>`).join('')}</tbody></table>`
 }
 // Both drawings share rows and slots. Keep unchanged players anchored, even
 // when one of several central players moved to another line.
 function positions(lineup){
  const {players,shared,moved}=lineup
  const result=[new Map(),new Map()]
  const starters=['before','after'].map(side=>players.filter(p=>p[side]?.started).map(p=>p[side]))
  const lines=[['GK'],...A.roleLines].filter(row=>starters.some(team=>team.some(p=>row.includes(p.starting_role))))
  const fixed=shared.filter(p=>!moved.includes(p))
  const inRole=(team,role)=>team.filter(p=>p.starting_role===role)
  for(const [row,roles] of lines.entries()){
   const y=100-(row+.5)*100/lines.length
   const slots=roles.flatMap(role=>{
    const count=Math.max(...starters.map(team=>inRole(team,role).length))
    return Array.from({length:count},()=>role)
   })
   for(const role of new Set(slots)){
    const xs=slots.flatMap((r,i)=>r===role?[(i+.5)*100/slots.length]:[])
    const anchors=fixed.filter(p=>p.before.starting_role===role)
    // Keep a pair on opposite sides when a trio becomes a pair.
    if(xs.length===3 && starters.some(team=>inRole(team,role).length===2)){
     xs.push(xs.splice(1,1)[0])
    }
    for(const [i,team] of starters.entries()){
     const others=inRole(team,role).filter(a=>!anchors.some(p=>p.uid===a.uid))
     anchors.concat(others).forEach((p,j)=>result[i].set(p.uid,{role,x:xs[j],y,width:100/slots.length}))
    }
   }
  }
  return result
 }

 const personName=p=>(p.after||p.before).name
 const playerButton=p=>`<button data-xi="${p.uid}">${esc(personName(p))}</button>`
 function changes(xi){
  const group=(label,list)=>list.length?
    `<div class="rm-changes"><span>${label}</span><div>${list.map(playerButton).join('')}</div></div>`:''
  return `<div class="rm-heading"><h3>선발 변경 ${xi.onlyAfter.length}명</h3>
   <small>공통 선발 ${xi.shared.length}명 · 위치 ${xi.moved?'변경 '+xi.moved.length+'명':'미확인'}</small></div>
   ${group('직전만',xi.onlyBefore)}${group('이번만',xi.onlyAfter)}`
 }
 function playerRows(p){
  const atStart=a=>a?.started?a.starting_role||'위치 미확인':position(a)
  const value=key=>a=>a?.played?num(a[key]):'—'
  const rows=[['출전',position],['골',value('goals')],['도움',value('assists')],['슈팅',value('shots')],['유효 슈팅',value('on_target')]]
  return `<div class="rm-heading"><h3>${face(p.after||p.before)}${esc(personName(p))}</h3>
   <b>${esc(atStart(p.before))} → ${esc(atStart(p.after))}</b></div>
   <table aria-label="선수 기록 비교"><thead><tr><th scope="col">선수 기록</th><th scope="col">직전</th><th scope="col">이번</th></tr></thead>
   <tbody>${rows.map(([label,read])=>`<tr><th scope="row">${label}</th><td>${esc(read(p.before))}</td><td>${esc(read(p.after))}</td></tr>`).join('')}</tbody></table>`
 }
 function bindLineup(root,pair){
  const xi=pair.lineup,fixtures=[pair.previous,pair.current]
  const teamBox=root.querySelector('.rm-team'),info=root.querySelector('.rm-info')
  const coords=xi.hasPitch?positions(xi):null
  const markers=xi.players.filter(p=>p.before?.started || p.after?.started)
  teamBox.innerHTML=`<div class="rm-heading" aria-live="polite"><h3></h3><b></b></div>
   ${xi.hasPitch?`<div class="rm-pitch" role="group" aria-label="우리 팀 선발 배치">
    <svg viewBox="0 0 360 370" preserveAspectRatio="none" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.3">
     <rect x="8" y="8" width="344" height="354"/>
     <path d="M8 185H352 M94 8V65H266V8 M140 8V32H220V8 M94 362V305H266V362 M140 362V338H220V362"/>
     <circle cx="180" cy="185" r="43"/><circle cx="180" cy="185" r="2" fill="currentColor"/>
    </svg>
    ${markers.map(p=>`<button data-xi="${p.uid}" class="${xi.moved.includes(p)?'rm-moved':xi.shared.includes(p)?'':'rm-only'}"><i></i><span></span></button>`).join('')}
   </div>
   <div class="rm-key"><span>공통 선발</span><span class="rm-moved">위치 변경</span><span class="rm-only">이 경기만 선발</span></div>`:''}`
  const comparison=xi.shared?changes(xi):'<div class="muted">두 경기의 선발 11명을 모두 확인할 수 없어 변경 수를 표시하지 않습니다.</div>'
  info.insertAdjacentHTML('afterbegin',comparison+`<section class="rm-person" aria-live="polite" aria-atomic="true"></section>`)
  const list=document.createElement(xi.hasPitch?'details':'div')
  list.className='rm-list'
  teamBox.append(list)
  const buttons=[...root.querySelectorAll('[data-meeting]')]
  const pins=teamBox.querySelectorAll('[data-xi]')
  function selectGame(i){
   const f=fixtures[i]
   buttons.forEach((b,n)=>b.setAttribute('aria-pressed',String(n===i)))
   teamBox.querySelector('h3').textContent=i?'이번 선발':'직전 선발'
   teamBox.querySelector('b').textContent=xi.hasPitch?f.formations[f.us].opening.name:'위치 미확인'
   const side=i?'after':'before'
   const rows=xi.players.filter(p=>p[side])
   const summary=xi.hasPitch?`<summary>선수 명단 · ${rows.length}명</summary>`:''
   list.innerHTML=summary+(rows.map(p=>{
    const a=p[side]
    return `<button data-xi="${p.uid}"><span>${face(a)}${esc(a.name)}</span><small>${position(a)}</small></button>`
   }).join('')||'<p class="muted">확인된 선수 기록이 없습니다.</p>')
   for(const button of list.querySelectorAll('button'))
    button.setAttribute('aria-pressed',String(Number(button.dataset.xi)===selected))
   pins.forEach((pin,n)=>{
    const p=markers[n],slot=coords[i].get(p.uid)
    pin.hidden=!slot
    if(!slot)return
    const name=(i?p.after:p.before).name
    const status=xi.moved.includes(p)?'위치 변경':xi.shared.includes(p)?'공통 선발':'이 경기만 선발'
    pin.setAttribute('aria-label',name+' '+slot.role+' · '+status)
    pin.title=name
    pin.firstElementChild.innerHTML=face(p[side])+'<b>'+esc(slot.role)+'</b>'
    pin.lastElementChild.textContent=name
    pin.style.left=slot.x+'%'
    pin.style.top=slot.y+'%'
    pin.style.width=slot.width+'%'
   })
  }
  buttons.forEach((b,i)=>b.onclick=()=>selectGame(i))
  let selected
  function selectPlayer(p){
   if(!p)return
   selected=p.uid
   root.querySelector('.rm-person').innerHTML=playerRows(p)
   for(const button of root.querySelectorAll('[data-xi]'))
    button.setAttribute('aria-pressed',String(Number(button.dataset.xi)===p.uid))
  }
  root.onclick=e=>{
   const button=e.target.closest('[data-xi]')
   if(button)selectPlayer(xi.players.find(p=>p.uid===Number(button.dataset.xi)))
  }
  selectGame(1)
  selectPlayer(xi.moved?.[0]||xi.shared?.[0]||xi.onlyAfter?.[0]||xi.players[0])
 }

 function open(pair){
  if(session)return
  GoalReplay.close(false)
  const root=document.createElement('section')
  root.id='rematch'
  root.setAttribute('aria-label','지난 맞대결')
  session={root,top:$('detail').scrollTop,windowTop:window.scrollY}
  root.innerHTML=`<div class="rm-toolbar">
    <button id="closeRematch">${arrow} 주요 지표로 돌아가기</button>
    <span id="rmUpdate" role="status"></span>
    <small>저장본 전체 · 모든 대회 · 홈·원정</small>
   </div>
   ${pair.incomplete?'<div class="muted">구단이나 경기일을 확인할 수 없는 기록은 제외했습니다.</div>':''}
   ${Stands.rematch(pair)}
   <div class="rm-meetings" role="group" aria-label="선발을 볼 경기">${meeting(pair.previous,0)}${meeting(pair.current,1)}</div>
   <div class="rm-body"><section class="rm-team"></section><section class="rm-info">${stats(pair.stats)}</section></div>`
  bindLineup(root,pair)
  $('sheet').hidden=true
  $('sheet').after(root)
  $('closeRematch').onclick=()=>close(true)
  root.querySelector('[data-meeting="1"]').focus({preventScroll:true})
  if(root.getBoundingClientRect().bottom>Math.min(innerHeight,$('detail').getBoundingClientRect().bottom))
   root.scrollIntoView({block:'start'})
 }
 // Hold only the latest table refresh. Live status continues independently.
 function defer(update){
  if(!session)return false
  if('squad' in update){
   session.pending=update
   write($('rmUpdate'),'새 저장본 도착 · 닫으면 반영')
   return true
  }
  if(session.pending && update.trends){
   session.pending.trends=update.trends
   return true
  }
  return false
 }
 function close(restoreFocus){
  if(!session)return false
  const {root,top,windowTop,pending}=session
  session=null
  root.remove()
  $('sheet').hidden=false
  $('detail').scrollTop=top
  if(narrow.matches)window.scrollTo(0,windowTop)
  if(pending){
   const following=!view.pinned
   view.pinned=A.key(view.fixture)
   receive(pending)
   if(following && view.pinned && view.fixture===view.list[0]){
    view.pinned=null
    updateSelection()
   }
  }
  if(restoreFocus)focusControl($('openRematch')||$('league')||$('checkSource'))
  return true
 }
 return {entry,open,close,defer}
})()
