'use strict'

// A week is seven calendar dates, independent of the computer's time zone.
const Training=(()=>{
 const labels={
  0:'전체',1:'필드 선수',2:'공격',3:'점유율',4:'수비',5:'전술',6:'신체',7:'지구력',8:'몸싸움',9:'신속함',
  10:'회복',11:'휴식',12:'이동',13:'경기',14:'경기',16:'골키퍼',
  100:'경기 전술',101:'팀워크',102:'수비 형태',103:'공격 시 움직임',104:'실전 연습',105:'경기 사전 검토',
  200:'측면 공격',201:'신중한 공격',202:'다이렉트 공격',203:'압박 수비',204:'수비 재정비',205:'측면 수비',
  206:'쉐도우 플레이 공격',207:'쉐도우 플레이 수비',208:'마무리 시도',209:'기회 창출',210:'공 점유',
  211:'볼 배급',212:'공수전환 - 압박',213:'공수전환 - 제한',214:'땅볼 수비',215:'공중볼 수비',
  220:'중첩된 공격',221:'앞으로 나아가서 수비',222:'수비 진영에서 플레이',
  300:'세트 플레이 방식',302:'코너킥 공격',305:'페널티킥',401:'팀 결속력'
 }
 // Only the preset layout, not a dated calendar cell, was available for these codes.
 const inferred=new Set([7,8,9,210,213,305,401])
 const special={10:'recovery',11:'rest',12:'travel',13:'match',14:'match',105:'review'}
 const kind=(n,custom)=>special[n]||(labels[n]||custom[n]?'work':'unknown')
 const symbols={
  recovery:'M2 11h4l3-7 3 13 3-8 2 2h3',
  travel:'M2 10l17-7-7 17-2-8z',
  review:'M5 5H3v14h15V5h-2M7 3h7v4H7zM7 13l2 2 5-5'
 }
 function slotIcon(type){
  if(type==='match')return ball
  if(!symbols[type])return ''
  return `<svg aria-hidden="true" width="16" height="16" viewBox="0 0 22 22" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" fill="none"><path d="${symbols[type]}"/></svg>`
 }
 const estimated=(n,custom)=>inferred.has(n)&&!custom[n]
 function name(n,custom={}){
  if(!special[n]&&custom[n])return custom[n]
  return labels[n]?labels[n]+(estimated(n,custom)?'*':''):`코드 ${n}`
 }
 const shift=(start,days)=>new Date(Date.parse(start)+86400000*days).toISOString().slice(0,10)
 const md=date=>date.slice(5).replace('-','.')
 const range=w=>`${md(w.start)} – ${md(shift(w.start,6))}`
 const game=slots=>slots.some(c=>c===13||c===14)
 const matchDays=w=>w.sessions.flatMap((d,i)=>game(d)?[i]:[])
 const current=(weeks,today)=>weeks.findIndex(w=>w.start<=today && shift(w.start,6)>=today)
 const weekday=date=>'일월화수목금토'[new Date(date).getUTCDay()]
 const referenceKey=w=>w.name.trim()
 const prefsDefault=()=>({references:{},exceptions:{},notes:[],labels:{}})

 // Windows OCR splits underlined names and sometimes reads 훈련 as 후련.
 const cleanName=text=>text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'')
 function distance(a,b){
  let row=Array.from({length:b.length+1},(_,i)=>i)
  for(let i=0;i<a.length;i++){
   const next=[i+1]
   for(let j=0;j<b.length;j++)next.push(Math.min(next[j]+1,row[j+1]+1,row[j]+Number(a[i]!==b[j])))
   row=next
  }
  return row[b.length]
 }
 function matchPlayer(text,players){
  const key=cleanName(text)
  if(!key||key.length>64)return null
  const tolerance=/^[a-z]+$/.test(key)?Math.min(2,Math.floor(key.length/6)):0
  const hits=[]
  for(const p of players){
   for(const raw of [p.name,p.identity?.full_name]){
    if(!raw)continue
    const other=cleanName(raw)
    if(other===key){hits.push({uid:p.uid,name:p.name,exact:true});break}
    if(tolerance&&Math.abs(key.length-other.length)<=tolerance&&distance(key,other)<=tolerance){
     hits.push({uid:p.uid,name:p.name,exact:false})
    }
   }
  }
  const exact=hits.filter(h=>h.exact)
  if(exact.length)return exact.length===1?exact[0]:null
  return new Set(hits.map(h=>h.uid)).size===1?hits[0]:null
 }

 // Match a single report on the same frame. Ignore the inbox list to its left.
 function readMail(lines,players){
  if(!lines?.length)return null
  const compact=text=>text.normalize('NFKC').replace(/\s/g,'').replaceAll('후련','훈련')
  const anchor=lines.find(l=>/훈련수준에대해서?불만을표시/.test(compact(l.text)))
  if(!anchor)return null
  const rows=[]
  for(const l of lines.filter(l=>l.x>=anchor.x-20&&l.y>=anchor.y-5&&l.y<=anchor.y+220).sort((a,b)=>a.y-b.y)){
   if(!rows.length||l.y-rows.at(-1)[0].y>6)rows.push([])
   rows.at(-1).push(l)
  }
  const body=compact(rows.flatMap(row=>row.sort((a,b)=>a.x-b.x)).map(l=>l.text).join(''))
  const report=body.match(/훈련수준에대해서?불만을표시했습니다[.。]?(.{1,500}?)모두현재훈련에불만족스럽다고합니다[.。]?/)
  if(!report)return null
  const tail=body.slice(report.index+report[0].length)
  const low=/^대부분(?:현재받고있는)?훈련수준이낮아서불만이다(?:[.。]|$)/.test(tail)
  const reason=low?'다수의 사유 · 훈련 수준이 낮음':'사유 미확인'
  // A stray comma can appear inside the last letters of an underlined surname.
  const parts=report[1].replace(/,([a-z])(?=,|$)/gi,'$1').split(/[,、]/)
  const members=[]
  for(const part of parts){
   const player=matchPlayer(part,players)
   if(player&&!members.some(m=>m.uid===player.uid))members.push(player)
  }
  return {reason,members,unmatched:parts.length-members.length}
 }
 // Match-relative comparison first, then account for sessions moved elsewhere in the week.
 function compare(w,ref,custom){
  const expected=matchDays(ref),actual=matchDays(w)
  const diffs=[]
  if(actual.length!==expected.length)diffs.push(`경기 수가 기준 ${expected.length}회에서 ${actual.length}회로 변경`)
  const pending=[]
  const available=w.sessions.map(day=>[...day])
  const mappings=new Map()
  if(actual.length===expected.length){
   expected.forEach((d,i)=>mappings.set(d,actual[i]))
   for(const step of [-1,1])expected.forEach((d,i)=>{
    const from=d+step,to=actual[i]+step
    if(from>=0 && from<7 && to>=0 && to<7 && !mappings.has(from) && !game(w.sessions[to]))mappings.set(from,to)
   })
  }
  const take=(day,c)=>{
   const at=day.indexOf(c)
   if(at<0)return false
   day.splice(at,1)
   return true
  }
  for(const [i,day] of ref.sessions.entries()){
   const target=mappings.get(i)??i
   for(const [slot,c] of day.entries()){
    if(!['work','unknown'].includes(kind(c,custom)))continue
    if(!take(available[target],c))pending.push({target,c})
    else if(w.sessions[target][slot]===12){
     diffs.push(`${md(shift(w.start,target))} ${slot+1}번째 칸 이동 · ${name(c,custom)} 시간 변경`)
    }
   }
  }
  for(const {target,c} of pending){
   const to=available.findIndex(day=>take(day,c))
   const title=`${md(shift(w.start,target))} ${name(c,custom)}`
   const travel=w.sessions[target].includes(12)?' · 이동일':''
   if(to>=0)diffs.push(`${title} → ${md(shift(w.start,to))}${travel}`)
   else if(kind(c,custom)==='unknown'||available.some(day=>day.some(n=>kind(n,custom)==='unknown')))diffs.push(`${title} 대조 보류 · 미확인 코드${travel}`)
   else diffs.push(`${title} 누락${travel}`)
  }
  for(const [i,day] of available.entries()){
   for(const c of day)if(kind(c,custom)==='work')diffs.push(`${md(shift(w.start,i))} ${name(c,custom)} 추가`)
  }
  return diffs
 }

 function inspect(weeks,index,prefs=prefsDefault()){
  const week=weeks[index],custom=prefs.labels||{}
  const totals={work:0,match:0,recovery:0,rest:0,travel:0,review:0,unknown:0}
  const checks=[],counts=new Map()
  const next=weeks[index+1],prev=weeks[index-1]
  const following=next?.start===shift(week.start,7)?next.sessions[0]:null
  const preceding=prev?.start===shift(week.start,-7)?prev.sessions[6]:null
  function checkRecovery(before,after,i){
   if(!before||!game(before)||after?.includes(10))return
   const date=md(shift(week.start,i))
   if(!after)checks.push(`${date} 회복 확인 불가 · 다음 주 자료 없음`)
   else if(game(after))checks.push(`${date} 연속 경기 · 회복 확인`)
   else checks.push(`${date} 경기 다음 날 회복 없음${after.includes(12)?' · 이동일':''}`)
  }
  checkRecovery(preceding,week.sessions[0],0)
  week.sessions.forEach((day,i)=>{
   checkRecovery(day,week.sessions[i+1]||following,i+1)
   for(const c of day){
    const type=kind(c,custom)
    totals[type]++
    if(type==='work')counts.set(c,(counts.get(c)||0)+1)
   }
  })
  const key=referenceKey(week)
  const ref=Object.hasOwn(prefs.references,key)?prefs.references[key]:null
  const diffs=ref?compare(week,ref,custom):[]
  const fingerprint=JSON.stringify([key,week.sessions,ref?.sessions,diffs])
  const accepted=!!diffs.length && prefs.exceptions[week.start]===fingerprint
  return {totals,checks,counts,ref,diffs,fingerprint,accepted,following,preceding}
 }

 let files=[],loaded=false,loading=false,library={},manual='',preview=null,request=0,pending=false
 let selected='',mode='calendar',lastScope='',message='',problem='',listError='',settingsError=''
 let saving=null,selection='first',query='',sorting='condition_pct',draft=null
 let mail=null
 const active=()=>manual?preview:save
 const scope=()=>JSON.stringify([active()?.club_id,active()?.source])
 const prefs=()=>library[scope()]||prefsDefault()
 const bridge=()=>window.chrome?.webview
 const send=data=>bridge()?.postMessage(data)
 const weeks=()=>active()?.management?.training?.weeks||[]
 const canWrite=()=>loaded&&!loading&&!pending&&!settingsError&&!saving&&!!active()?.source&&active().club_id!=null
 function list(){
  if(loading||saving||!bridge())return
  loading=true
  send({training:'list'})
 }
 function selectFile(file){
  if(manual!==file){preview=null;selected='';draft=null}
  manual=file
  problem='';message=''
  request++
  pending=!!manual
  if(manual)send({training:'preview',id:request,file})
  paint()
 }
 function persist(changed,action){
  if(!canWrite())return
  saving={scope:scope(),prefs:changed,action}
  message='저장 중'
  send({training:'store',scope:saving.scope,prefs:changed})
  paint()
 }
 function receive(reply){
  if(reply.kind==='list'){
   loading=false
   files=reply.files||[]
   listError=reply.error||''
   settingsError=reply.settings_error||''
   if(reply.saved){library=reply.saved;loaded=true}
  }else if(reply.kind==='preview'){
   if(reply.id!==request||!manual)return
   pending=false
   if(!reply.error && reply.save?.source===manual){
    preview=reply.save
    problem=''
   }else problem=reply.error||'선택한 저장본과 분석 결과가 다릅니다.'
  }else if(reply.kind==='stored'){
   if(!saving||reply.scope!==saving.scope)return
   if(!reply.error)library[saving.scope]=saving.prefs
   if(scope()===saving.scope){
    message=reply.error?`저장 실패 · ${reply.error}`:'이 PC에 저장했습니다.'
    if(!reply.error && saving.action==='add')draft=null
   }
   saving=null
  }else{
   loading=false;pending=false;saving=null
   problem=reply.error||'다시 시도하세요.'
  }
  if(page==='training')paint()
 }
 function status(){
  if(!$('trStatus'))return
  const s=active()
  const state=manual?(pending?'읽는 중':problem?'갱신 보류':'직접 선택'):(statusData?.sources?.save_status||'자동 선택')
  write($('trStatus'),[state,s?.source,s?.imported_unix_ms?'마지막 성공 '+ts(s.imported_unix_ms):''].filter(Boolean).join(' · '))
  if(manual)write($('source'),`훈련 탭 전용 · ${manual}${s?' · '+s.players.length+'명':''}`)
 }
 function currentIndex(){
  const ws=weeks(),today=active()?.management?.as_of
  const picked=ws.findIndex(w=>w.start===selected)
  if(picked>=0)return picked
  const index=current(ws,today)
  if(index>=0)return index
  return today && ws[0]?.start<today?ws.length-1:0
 }
 function open(){
  if(!loaded)list()
  paint()
 }
 function update(){
  if(!manual)paint()
 }
 function header(s){
  const m=s?.management,match=s?.history?.matches?.[0]
  const club=s?.club||match?.sides[match.us]?.name||(s?.club_id!=null?`구단 ${s.club_id}`:'구단 미확인')
  const choices=[...new Set([...files,manual].filter(Boolean))]
  const info=m?`${weeks().length?weeks().length+'주':'달력 미확인'} · 개인 훈련 ${s.players.filter(p=>p.management?.training).length}/${s.players.length}명`:''
  return `<div class="tr-top"><div><h1>훈련 관리 <span>${s?esc(club)+' · '+esc(m?.as_of||'기준일 미확인'):''}</span></h1>
   <div class="tr-source" id="trStatus"></div></div>
   <div class="tr-actions">
    <select aria-label="훈련 저장본" id="trSource" ${!bridge()||saving?'disabled':''}>
     <option value="">최신 저장본 자동 선택</option>${choices.map(x=>`<option value="${esc(x)}" ${manual===x?'selected':''}>${esc(x)}</option>`).join('')}
    </select><button id="trRefresh" data-tr="refresh" ${pending||loading||saving||!bridge()?'disabled':''}>${manual?'새로고침':'목록 갱신'}</button>
   </div></div>
   <div class="tr-meta"><div class="tr-actions" role="group" aria-label="훈련 보기">
   ${[['calendar','주간 일정'],['players','선수별 훈련'],['notes',noteLabel()]].map(([key,text])=>`<button id="tr-${key}" data-tr="${key}" aria-pressed="${mode===key}">${text}</button>`).join('')}</div>
   <small>${esc(info)}${s?.baseline?' · 명단 '+esc(s.baseline):''}</small></div>
   ${manual?'<p class="tr-hint">직접 선택한 저장본은 훈련 탭에만 적용됩니다. 저장 후 새로고침하세요.</p>':''}
   ${[problem,listError,settingsError,m?.as_of_source==='game_info'?'게임 정보의 날짜를 사용해 실제 진행 날짜와 하루 차이가 날 수 있습니다.':''].filter(Boolean).map(e=>`<p class="tr-alert">${esc(e)}</p>`).join('')}
   <p id="trMessage" role="status">${esc(message)}</p>`
 }

 function calendar(){
  const ws=weeks(),today=active().management?.as_of
  if(!ws.length)return empty(active().management?.training_error||'팀 훈련 달력이 없습니다. 선수별 훈련은 따로 확인할 수 있습니다.')
  const i=currentIndex(),cur=current(ws,today)
  const options=ws.map((w,j)=>`<option value="${j}" ${i===j?'selected':''}>${w.start.replaceAll('-','.')} · ${esc(w.name||'일정 미지정')}</option>`).join('')
  const custom=prefs().labels||{}
  const codes=[...new Set(ws.flatMap(w=>w.sessions.flat()))].filter(n=>!special[n]&&(!labels[n]||inferred.has(n)||custom[n])).sort((a,b)=>a-b)
  return `<div class="tr-weeknav">
   <button data-tr="prev" id="trPrev" aria-label="이전 주" ${i===0?'disabled':''}>‹</button>
   <select aria-label="주차 선택" id="trWeek">${options}</select>
   <button data-tr="next" id="trNext" aria-label="다음 주" ${i===ws.length-1?'disabled':''}>›</button>
   <button data-tr="today" id="trToday" ${cur<0?'disabled':''}>이번 주</button>
   <small>${cur<0?'기준일이 달력 범위 밖입니다.':`${ws.length}주 · ${ws[0].start} – ${shift(ws.at(-1).start,6)}`}</small>
  </div>
  ${ws.slice(i,i+2).map((_,offset)=>weekView(i+offset,cur)).join('')}
  <p class="tr-hint">훈련 칸 수는 실제 부하와 다릅니다. 경기·이동·회복·휴식·사전 검토는 훈련 칸에서 제외합니다.</p>
  ${codes.length?`<details id="trCodes"><summary>추정·미확인 코드 이름 지정</summary>
    <p class="tr-hint">* 표시는 FM 기본 일정으로 추정한 이름입니다. FM에서 확인한 이름을 입력하거나 빈칸으로 저장해 기본 표시로 돌아갈 수 있습니다.</p>
    <div class="tr-code-fields">${codes.map(n=>`<label>코드 ${n}<input maxlength="32" data-code="${n}" value="${esc(custom[n]||'')}" placeholder="${labels[n]?name(n):'미확인'}"></label>`).join('')}</div>
    <button data-tr="labels" id="trLabels" ${canWrite()?'':'disabled'}>이름 저장</button></details>`:''}`
 }

 function weekView(i,cur){
  const ws=weeks(),w=ws[i],p=prefs(),custom=p.labels||{}
  const {totals:t,checks,counts,ref,diffs,accepted,preceding,following}=inspect(ws,i,p)
  const tag=i===cur?'이번 주':cur>=0&&i===cur+1?'다음 주':w.start.slice(0,4)
  const today=active().management?.as_of
  const days=w.sessions.map((day,j)=>{
   const date=shift(w.start,j)
   return `<div class="tr-day" ${date===today?'aria-current="date"':''}><div class="tr-day-head">${weekday(date)} <span>${md(date)}</span>${date===today?'<b>오늘</b>':''}</div>
    ${day.map((n,k)=>{
     const type=kind(n,custom)
     return `<div class="tr-slot" data-kind="${type}" title="${date} · ${k+1}번째 · 코드 ${n}${estimated(n,custom)?' · 기본 일정 대조 추정':custom[n]?' · 직접 지정':''}">${slotIcon(type)}<span>${esc(name(n,custom))}</span></div>`
    }).join('')}</div>`
  }).join('')
  const warning=[...checks,...(accepted?[]:diffs)]
  const boundary=[]
  if([...counts.keys()].some(n=>estimated(n,custom)))boundary.push('* FM 기본 일정으로 추정한 이름')
  if(preceding && game(preceding))boundary.push(`전주 경기 ${md(shift(w.start,-1))}`)
  if(following && game(following))boundary.push(`다음 경기 ${md(shift(w.start,7))}`)
  if(game(w.sessions[6]) && following?.includes(10))boundary.push(`${md(shift(w.start,7))} 회복 확인`)
  return `<section class="tr-week" data-start="${w.start}">
   <div class="tr-week-title"><h3><span>${tag}</span>${range(w)} <em>${esc(w.name||'일정 미지정')}</em></h3>
    <div class="tr-count"><b>경기 ${t.match}</b><b>훈련 ${t.work}${t.unknown?'+':''}</b><span>회복 ${t.recovery}</span><span>이동 ${t.travel}</span>${t.unknown?`<strong>미확인 ${t.unknown}</strong>`:''}</div>
   </div>
   <div class="tr-grid">${days}</div>
   ${boundary.length?`<p class="tr-edge">${boundary.join(' · ')}</p>`:''}
   ${warning.length?`<div class="tr-alert"><b>먼저 확인</b><ul>${warning.map(s=>`<li>${esc(s)}</li>`).join('')}</ul></div>`:''}
   <div class="tr-compare">
    <span>${ref?`기준 ${esc(ref.start)} · ${accepted?'허용한 조정 '+diffs.length+'건':diffs.length?'변경 '+diffs.length+'건':t.unknown?'코드 일치 · 훈련 수 확인 보류':'훈련 구성 일치'}`:'같은 이름의 주간 훈련과 비교할 수 있습니다.'}</span>
    ${diffs.length?`<button data-tr="accept" data-week="${i}" id="accept-${i}" ${canWrite()?'':'disabled'}>${accepted?'조정 취소':'이 주만 허용'}</button>`:''}
    ${w.name.trim()?`<button data-tr="reference" data-week="${i}" id="ref-${i}" ${canWrite()?'':'disabled'}>${ref?.start===w.start&&JSON.stringify(w.sessions)===JSON.stringify(ref.sessions)?'기준 해제':ref?'이 주로 기준 변경':'이 주를 기준으로'}</button>`:''}
   </div>
   <details id="trBreak-${i}"><summary>훈련별 비중과 기타 일정</summary>
    <div class="tr-ratios">${[...counts].sort((a,b)=>b[1]-a[1]).map(([n,num])=>`<div>${esc(name(n,custom))}<meter min="0" max="${t.work}" value="${num}"></meter>${num}칸 · ${Math.round(num/t.work*100)}%</div>`).join('')}</div>
    <small>추정 이름을 포함한 훈련 칸 기준 · 사전 검토 ${t.review} · 휴식 또는 빈 시간 ${t.rest} · 미확인 ${t.unknown}</small>
    ${accepted?`<p>허용한 조정 · ${diffs.map(esc).join(' / ')}</p>`:''}
   </details>
  </section>`
 }

 const satisfaction=p=>p.management?.training_satisfaction_hint
 const bySatisfaction=p=>satisfaction(p)?.score_raw??Infinity
 const complaint=p=>satisfaction(p)?.complaint_hint
 const timing=new Map([['current','현재 불만'],['past','과거 불만'],['past_request','과거 요청'],['uncertain','시점 미확인']])
 function timingLabel(p){
  const key=complaint(p)
  return timing.has(key)?`<span class="tr-timing" data-timing="${key}">${timing.get(key)}</span>`:''
 }
 function scoreCell(p){
  const item=satisfaction(p)
  if(!item)return '—'
  const {score_raw:score,previous_score_raw:before}=item
  const value=before==null?esc(score):`<small>${esc(before)} → </small>${esc(score)}`
  const grade=item.grade_hint?esc(item.grade_hint):'등급 미확인'
  return `<span title="원시 점수 · 상태값 ${esc(item.state_raw)} · 보조값 ${esc(item.modifier_raw)}">${value} · <b class="tr-grade" data-grade="${grade}">${grade}</b></span>`
 }
 function reasonCell(p){
  const item=satisfaction(p)
  if(!item)return '—'
  const code=esc(item.reason_code_raw)
  const hint=item.reason_hint?`${code} · ${esc(item.reason_hint)}${item.reason_code_raw===31?' (단일 사례)':''}`:
    `<small>${code} · ${item.reason_code_raw===0?'별도 사유 없음':'미해석'}</small>`
  if(recovery(p))return `부상·재활 중 · 저장값 ${hint}`
  if(item.complaint_hint==='current'&&![31,52].includes(item.reason_code_raw))return `불만 사유 미확인 · 저장값 ${hint}`
  return hint
 }
 function players(){
  const s=active(),m=s.management
  return `<div class="tr-panel">
   <div class="tr-actions"><input type="search" id="trQuery" aria-label="선수 이름 검색" placeholder="선수 이름 검색" value="${esc(query)}">
    <select id="trGroup" aria-label="훈련 명단">
     ${[['first','1군'],['all','전체 연결 선수'],['rehab','치료·재활 중']].map(([k,v])=>`<option value="${k}" ${selection===k?'selected':''}>${v}</option>`).join('')}
    </select>
    <select id="trOrder" aria-label="훈련 명단 정렬">
     ${[['condition_pct','컨디션 낮은 순'],['satisfaction','훈련 원시 점수 낮은 순'],['sharpness_pct','경기 감각 낮은 순'],['recent','최근 출전 많은 순'],['name','이름순']].map(([k,v])=>`<option value="${k}" ${sorting===k?'selected':''}>${v}</option>`).join('')}
    </select><b id="trTotal" role="status"></b>
   </div>
   <p class="tr-hint">이전 → 현재 점수 · FM 영문 선수 목록 기준으로 점수가 높을수록 <b>불만 → 무난 → 만족 → 매우 만족</b> 순입니다. 부상·재활 중에는 저장된 사유가 FM에서 가려질 수 있습니다.<br>최근 28일 1군 ${m?.club_matches_28d==null?'경기 미확인':m.club_matches_28d+'경기'} · 출전 / 선발 횟수 · 소속팀 외 경기는 제외됩니다. 역할·추가 훈련·복귀일은 추정값입니다.</p>
   <div class="tr-table" role="region" aria-label="선수별 훈련과 최근 출전" tabindex="0"><table><thead><tr>
    ${['선수','훈련 만족도(추정)','불만 시점 · 사유(추정)','컨디션','경기 감각','7일','14일','28일','훈련 역할','추가 집중','치료·재활'].map(t=>`<th scope="col">${t}</th>`).join('')}
   </tr></thead><tbody id="trPlayers"></tbody></table></div>
   <div id="trEmpty" class="empty" hidden>조건에 맞는 선수가 없습니다.<br><button data-tr="reset">전체 연결 선수 보기</button></div>
  </div>`
 }
 const recovery=p=>p.management?.medical?.recovery_hint
 function playerRows(){
  const s=active()
  const first=p=>s.club_id!=null&&p.team_id===s.club_id
  const value=p=>sorting==='satisfaction'?bySatisfaction(p):sorting==='recent'?-(p.management?.club_appearances?.played_28d??-1):p.management?.[sorting]??Infinity
  const term=A.fold(query)
  const rows=s.players.filter(p=>(selection==='all'||(selection==='first'?first(p):recovery(p)))&&A.fold(p.name).includes(term))
  $('trEmpty').hidden=!!rows.length
  $('trPlayers').closest('.tr-table').hidden=!rows.length
  rows.sort((a,b)=>(sorting==='name'?0:value(a)-value(b))||a.name.localeCompare(b.name,'ko'))
  const read=rows.filter(satisfaction)
  write($('trTotal'),`${rows.length}명 · 만족도 판독 ${read.length}명`+(read.length?` · 현재 불만 ${read.filter(p=>complaint(p)==='current').length}명 · 과거 불만 ${read.filter(p=>complaint(p)==='past').length}명`:''))
  $('trPlayers').innerHTML=rows.map(p=>{
   const m=p.management,t=m?.training,r=recovery(p),a=m?.club_appearances
   const count=n=>a?`${a['played_'+n+'d']} / ${a['starts_'+n+'d']}`:'—'
   const health=r?[r.stage_hint||'회복 중',r.type_name_hint,r.earliest_hint && r.latest_hint?`${md(r.earliest_hint)}~${md(r.latest_hint)}`:null].filter(Boolean).map(esc).join(' · '):s.management?.recovery_table_read&&m?'기록 없음':'미확인'
   return `<tr><td><b>${face(p)}${esc(p.name)}</b>${first(p)?'':' <small>1군 외</small>'}</td>
    <td>${scoreCell(p)}</td><td>${timingLabel(p)}${reasonCell(p)}</td>
    <td>${level(m?.condition_pct,100,'condition',pct(m?.condition_pct))}</td>
    <td>${level(m?.sharpness_pct,100,'sharpness',pct(m?.sharpness_pct))}</td>
    <td>${count(7)}</td><td>${count(14)}</td><td>${count(28)}</td>
    <td>${esc(t?.role_hint?.label_hint||t?.role_hint?.code)}</td>
    <td>${esc(t?.focus_hint||(t?`코드 ${t.focus_code}`:null))}</td><td class="${r?'tr-care':''}">${health}</td></tr>`
  }).join('')||'<tr><td colspan="11">조건에 맞는 선수가 없습니다.</td></tr>'
 }
 function saveReasons(s){
  const first=s.players.filter(p=>s.club_id!=null&&p.team_id===s.club_id)
  const read=first.filter(satisfaction)
  if(!read.length)return '<p class="tr-hint">저장본에서 1군 훈련 만족도를 읽지 못했습니다. 선수별 훈련에서 다른 명단을 확인할 수 있습니다.</p>'
  const groups=[...timing].map(([key,label])=>({
   key,label,players:read.filter(p=>complaint(p)===key).sort((a,b)=>bySatisfaction(a)-bySatisfaction(b))
  }))
  const counts=groups.filter(g=>g.players.length||g.key==='current'||g.key==='past')
  return `<div class="tr-reasons"><b>1군 훈련 불만 추정</b> <small>${esc(s.management?.as_of)} · 판독 ${read.length}/${first.length}명 · 등급 미확인 ${first.length-read.filter(p=>satisfaction(p).grade_hint).length}명</small>
   <div class="tr-totals">${counts.map(g=>`<b data-timing="${g.players.length?g.key:'empty'}">${g.label} ${g.players.length}명</b>`).join('')}</div>
   ${groups.map(g=>g.players.map(p=>`<div class="tr-reason">${timingLabel(p)}<b>${face(p)}${esc(p.name)}</b>${scoreCell(p)}<span>${reasonCell(p)}</span></div>`).join('')).join('')}
   <p class="tr-hint">현재 불만은 종합 등급이 ‘불만’인 선수만 집계합니다. 과거 불만과 요청은 선택한 저장본에 남은 사유입니다. 등급이나 부상 여부를 확인할 수 없거나 부상으로 사유가 가려지면 시점 판정을 보류합니다.</p>
  </div>`
 }
 const noteLabel=()=>mail&&!manual?'불만 기록 · 메일 판독':'불만 기록'
 function observe(frame){
  // The live window cannot be associated with a manually selected older save.
  const revision=JSON.stringify([save?.club_id,save?.source,save?.imported_unix_ms])
  if(offline||mail?.revision!==revision)mail=null
  if(offline||manual||!save?.source||save.club_id==null||frame?.state!=='collecting'||!frame.lines?.length)return
  const src=frame.sources
  if(src?.save_file!==save.source||src.save_imported_unix_ms!==save.imported_unix_ms||src.save_status!=='저장 기준')return
  if(!(frame.expires_unix_ms>=Date.now())||!frame.last_success_unix_ms)return
  const report=readMail(frame.lines,save.players)
  if(!report)return
  const key=JSON.stringify(report)
  if(key===mail?.key)return
  mail={...report,revision,key,time:frame.last_success_unix_ms,date:'',
   selected:new Set(report.members.filter(m=>m.exact).map(m=>m.uid))}
  if(page!=='training')return
  if($('tr-notes'))write($('tr-notes'),noteLabel())
  if($('trMail'))$('trMail').innerHTML=mailView()
 }
 function mailView(){
  if(manual)return '<p class="tr-hint">메일 자동 판독은 최신 저장본 자동 선택에서 사용할 수 있습니다.</p>'
  if(!mail)return '<p class="tr-hint">FM 수신함에서 코치의 ‘훈련에 대해 보고’ 메일을 여세요. 단체 불만 본문을 읽으면 여기서 사유와 선수를 확인할 수 있습니다.</p>'
  return `<div class="tr-mail">
   <div class="tr-actions"><b>최근 메일 · ${esc(mail.reason)}</b><small>화면 판독 ${ts(mail.time)}</small></div>
   <p class="tr-hint">메일 당시의 단체 보고입니다. 선수별 원인과 현재 만족도는 확인할 수 없습니다.${mail.unmatched?' 명단 대조 실패 '+mail.unmatched+'건.':''}</p>
   ${mail.members.length?`<div class="tr-actions">${mail.members.map(m=>`<label><input id="trMember-${m.uid}" type="checkbox" value="${m.uid}" ${mail.selected.has(m.uid)?'checked':''}> ${esc(m.name)}${m.exact?'':' <em>이름 확인</em>'}</label>`).join('')}</div>
   <div class="tr-actions"><label>FM 메일 날짜 <input id="trMailDate" type="date" value="${esc(mail.date)}"></label>
    <button id="trStoreMail" data-tr="mail" ${canWrite()?'':'disabled'}>선택한 선수 기록</button></div>`:''}
  </div>`
 }
 function notes(){
  const s=active(),players=[...s.players].sort((a,b)=>a.name.localeCompare(b.name,'ko'))
  const d=draft||{date:s.management?.as_of||'',text:''}
  return `<div class="tr-panel">
   ${saveReasons(s)}
   <h3>훈련 불만 메일과 직접 기록</h3>
   <div id="trMail" aria-live="polite">${mailView()}</div>
   <p class="tr-hint">직접 기록할 때는 FM 메일에서 날짜와 개별 사유를 확인하세요. 기록은 이 PC에 저장본 이름과 구단별로 보관됩니다.</p>
   <div class="tr-actions">
    <input id="trDate" type="date" aria-label="불만 날짜" value="${esc(d.date)}">
    <select id="trPlayer" aria-label="대상 선수">${players.map(p=>`<option value="${p.uid}" ${p.uid===d.uid?'selected':''}>${esc(p.name)} · ${p.uid}</option>`).join('')}</select>
    <input id="trNote" aria-label="메일 내용" maxlength="300" placeholder="메일 내용" value="${esc(d.text)}">
    <button id="trAdd" data-tr="add" ${canWrite()&&players.length?'':'disabled'}>기록 추가</button>
   </div>
   ${prefs().notes.map((note,i)=>`<div class="tr-note"><span>${esc(note.date)}</span>
    <b>${esc(players.find(p=>p.uid===note.uid)?.name||'UID '+note.uid)}</b>
    <span>${esc(note.text)}</span><button id="remove-${i}" data-tr="remove" data-index="${i}" ${canWrite()?'':'disabled'}>삭제</button></div>`).join('')||empty('아직 기록한 메일이 없습니다.')}
  </div>`
 }
 function paint(){
  const root=$('page'),s=active(),key=scope(),changed=lastScope!==key
  if(changed){
   selected='';draft=null;query='';lastScope=key
   selection=s?.club_id!=null && s.players.some(p=>p.team_id===s.club_id)?'first':'all'
  }
  const opened=changed?[]:[...root.querySelectorAll('details[open]')].map(el=>el.id)
  const focus=root.contains(document.activeElement)?document.activeElement.id:''
  const top=changed?0:root.scrollTop
  const body=!s?(pending?empty('저장본에서 훈련 자료를 읽고 있습니다.'):`<div class="empty">${problem?'저장본을 확인하고 다시 시도하세요.':'세이브와 같은 경력의 선수단 HTML이 필요합니다.'}${checkSource}</div>`):
   mode==='calendar'?calendar():mode==='players'?players():notes()
  root.innerHTML=`<div class="tr-wrap">${header(s)}${body}</div>`
  if(mode==='players'&&s)playerRows()
  for(const id of opened)if($(id))$(id).open=true
  root.scrollTop=top
  if(focus)$(focus)?.focus({preventScroll:true})
  status()
 }
 function captureNote(){
  if($('trDate'))draft={date:$('trDate').value,uid:Number($('trPlayer').value),text:$('trNote').value}
 }
 function change(el){
  if(el.id==='trSource')return selectFile(el.value)
  if(mail&&el.id==='trMailDate'){mail.date=el.value;return}
  if(mail&&el.id.startsWith('trMember-')){
   if(el.checked)mail.selected.add(Number(el.value))
   else mail.selected.delete(Number(el.value))
   return
  }
  if(el.id==='trWeek'){selected=weeks()[Number(el.value)].start;paint()}
  if(el.id==='trGroup'){selection=el.value;playerRows()}
  if(el.id==='trOrder'){sorting=el.value;playerRows()}
  if(el.id==='trQuery'){query=el.value;playerRows()}
  if(mode==='notes')captureNote()
 }
 function click(b){
  const action=b.dataset.tr
  message=''
  if(['calendar','players','notes'].includes(action)){mode=action;paint();return}
  if(action==='reset'){
   $('trGroup').value=selection='all'
   $('trQuery').value=query=''
   playerRows()
   return focusControl($('trQuery'))
  }
  if(action==='refresh'){
   list()
   if(manual)selectFile(manual)
   else paint()
   return
  }
  if(['prev','next','today'].includes(action)){
   selected=action==='today'?'':weeks()[currentIndex()+(action==='prev'?-1:1)].start
   paint()
   if(!$(b.id)||$(b.id).disabled)$('trWeek').focus()
   return
  }
  if(!canWrite())return
  const p=structuredClone(prefs())
  if(action==='labels'){
   p.labels??={}
   for(const input of document.querySelectorAll('[data-code]')){
    const value=input.value.trim()
    if(value)p.labels[input.dataset.code]=value
    else delete p.labels[input.dataset.code]
   }
  }else if(action==='mail'){
   if(manual||!mail)return
   const {date,selected,reason}=mail
   if(!date||!selected.size){
    write($('trMessage'),'FM 메일 날짜와 대상 선수를 확인하세요.')
    if(!date)$('trMailDate').focus()
    return
   }
   const text=`단체 훈련 불만 보고 · ${reason} (개인 사유 미확인)`
   const added=mail.members.filter(m=>selected.has(m.uid)&&!p.notes.some(n=>n.uid===m.uid&&n.date===date&&n.text===text))
   if(!added.length){write($('trMessage'),'이미 기록한 메일입니다.');return}
   p.notes.unshift(...added.map(({uid})=>({uid,date,text})))
  }else if(action==='add'){
   captureNote()
   if(!draft.date||!draft.text.trim()){
    write($('trMessage'),'날짜와 메일 내용을 입력하세요.')
    $(!draft.date?'trDate':'trNote').focus()
    return
   }
   p.notes.unshift(draft)
  }else if(action==='remove')p.notes.splice(Number(b.dataset.index),1)
  else if(action==='reference'||action==='accept'){
   const index=Number(b.dataset.week),w=weeks()[index],key=referenceKey(w)
   const {ref,fingerprint,accepted}=inspect(weeks(),index,p)
   if(action==='accept'){
    if(accepted)delete p.exceptions[w.start]
    else p.exceptions[w.start]=fingerprint
   }else if(ref?.start===w.start && JSON.stringify(w.sessions)===JSON.stringify(ref.sessions))delete p.references[key]
   else p.references={...p.references,[key]:{start:w.start,sessions:w.sessions}}
  }else return
  persist(p,action)
 }
 return {open,update,status,receive,change,click,inspect,current,compare,name,readMail,observe}
})()
if(typeof module!=='undefined')module.exports=Training
