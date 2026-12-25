'use strict'

const World=(()=>{
 const templates=`<article class="cw-panel" aria-label="Companion World">
 <div class="cw-roof">
  <div class="cw-brand">
   <svg width="37" height="33" aria-hidden="true" viewBox="0 0 36 32" fill="none">
    <path d="m2 17 16-9 16 9v5l-16 9L2 22Z" fill="#274e86"/>
    <path d="m18 26 16-9v5l-16 9Z" fill="#142f60"/>
    <path d="m2 17 16-9 16 9-16 9Z" fill="#13ad83"/>
    <path d="m6 17 12-6.7L30 17l-12 6.7Zm6-3.3 12 6.6" stroke="#cefff1" stroke-width="1.2"/>
    <ellipse cx="18" cy="17" rx="3.2" ry="1.8" stroke="#cefff1"/>
    <path d="M18 9V1" stroke="currentColor" stroke-width="1.6"/>
    <path d="m19 1 9 2-9 3Z" fill="#3894ff"/>
   </svg>
   <h2>Companion <b>World</b></h2>
  </div>
  <div class="cw-stamp">
   <button type="button" class="cw-follow" aria-pressed="true" title="세이브 일정에 따라 자동 전환">자동 전환</button><span class="cw-date"></span>
   <span class="cw-weather">
    <svg class="cw-sun" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="5" fill="currentColor"/><path d="M12 1v3m0 16v3M1 12h3m16 0h3M4 4l2 2m12 12 2 2M4 20l2-2M18 6l2-2"/></svg>
    <svg class="cw-shower" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="2"><path d="M6 14a5 5 0 0 1-1-9.5A7 7 0 0 1 18 6a4 4 0 0 1 0 8H6ZM8 17l-1 2m6-2-2 5m7-5-1 2"/></svg>
    <svg class="cw-snow" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="2"><path d="M12 2v20M3 7l18 10M3 17 21 7M9 4l3 3 3-3M9 20l3-3 3 3M3 11l4-2-1-4M21 11l-4-2 1-4M3 13l4 2-1 4M21 13l-4 2 1 4"/></svg>
    <span></span>
   </span>
  </div>
 </div>
 <div class="cw-rail" role="group" aria-label="장면 선택">
  <button type="button" class="cw-place" aria-pressed="true">
   <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="M12 4v16M2 9h3v6H2m20-6h-3v6h3"/><circle cx="12" cy="12" r="3"/></svg>
   코밤 훈련장 <small>훈련일</small>
  </button>
  <button type="button" class="cw-place" aria-pressed="false">
   <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><ellipse cx="12" cy="10" rx="10" ry="3.5"/><path d="m2 10 1.5 8c4 3 13 3 17 0l1.5-8M6 7V2l4 1.4-4 1.4m10 2V2l4 1.4-4 1.4M9 20v-4h6v4"/></svg>
   스탬퍼드 브리지 <small>경기일</small>
  </button>
 </div>
 <section class="cw-stage" aria-label="현장의 인물들">
  <img class="cw-art" alt="">
  <canvas class="cw-air" width="1600" height="900" aria-hidden="true"></canvas>
  <div class="cw-voices"></div>
  <div class="cw-tools" role="group" aria-label="풍경 설정">
   <button type="button" class="cw-marks" aria-label="말풍선 숨기기" title="말풍선 숨기기">
    <svg viewBox="0 0 24 24" stroke="currentColor" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 18H4a2 2 0 0 1-2-2V6c0-1.1.9-2 2-2h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-9l-5 4Z"/><path d="M7 11h.1m4.9 0h.1m4.9 0h.1" stroke-width="2.8"/><path class="cw-absent" d="M2 2l20 20" stroke-width="2.5"/></svg>
   </button>
   <button type="button" class="cw-motion" aria-label="움직임 멈추기" title="움직임 멈추기">
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path class="cw-freeze" d="M5.5 4h4.6v16H5.5zm8.4 0h4.6v16h-4.6z"/><path class="cw-resume" d="M6 3.8 20 12 6 20.2Z"/></svg>
   </button>
  </div>
 </section>
 <div class="cw-dialog">
  <div class="cw-face"><canvas width="88" height="88" aria-hidden="true"></canvas><span></span></div>
  <div aria-live="polite" aria-atomic="true"><div class="cw-who"><h3></h3><span class="cw-role"></span></div><p class="cw-line"></p></div>
  <button type="button" class="cw-next" aria-label="다음 인물"><span>다음 인물</span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg></button>
 </div>
  <div class="cw-legend"><span><i></i><span class="cw-activity"></span></span><span>동작·날씨·대사는 가상 연출</span></div>
</article>`
 let art,active,loading=false,timer,manual=null,lastDate='',paused=matchMedia('(prefers-reduced-motion: reduce)').matches,quiet=false
 const reduced=matchMedia('(prefers-reduced-motion: reduce)')
 const hash=v=>Array.from(String(v)).reduce((n,ch)=>Math.imul(n^ch.codePointAt(0),16777619)>>>0,2166136261)
 const pick=(items,seed)=>items[seed%items.length]
 function data(s,html){
  const today=s?.management?.as_of||(s?.year&&s.day_code?new Date(Date.UTC(s.year,0,s.day_code)).toISOString().slice(0,10):null)
  const fixtures=(s?.history?.matches||[]).filter(g=>g.sides?.length===2&&(!today||g.date<=today)).sort((a,b)=>b.date.localeCompare(a.date))
  const week=s?.management?.training?.weeks?.find(w=>w.start<=today&&Date.parse(today)-Date.parse(w.start)<7*86400000)
  const slots=week?.sessions?.[(Date.parse(today)-Date.parse(week.start))/86400000]||[]
  const played=fixtures.find(g=>g.date===today)
  const isMatch=Boolean(played)||slots.some(c=>c===13||c===14)
  // Never guess today's opponent from an earlier match.
  const fixture=isMatch?played:fixtures.find(g=>g.us===0)||fixtures[0]
  const side=fixtures[0]?.sides[fixtures[0].us]
  const club=side?.name||s?.club||''
  const candidates=s?.players||[]
  const people=candidates.length?candidates.filter(p=>p.identity?.relation?p.identity.relation==='first_team':s.club_id==null||p.team_id===s.club_id):
    (html?.players||[]).map((p,i)=>({name:p['이름'],uid:html.save_uids?.[i],position:p['포지션']})).filter(p=>p.name)
  const unavailable=p=>p.management?.medical?.recovery_hint
  const healthy=people.filter(p=>!unavailable(p))
  const rehab=people.filter(unavailable)
  const seed=hash(String(today)+club)
  const keepers=healthy.filter(p=>p.profile?.positions?.GK>=15||/^(GK|골키퍼)/i.test(p.position)||fixtures[0]?.lineup?.some(a=>a.uid===p.uid&&a.starting_slot==='GK'))
  const outfield=healthy.filter(p=>!keepers.includes(p)).sort((a,b)=>hash(a.uid+':'+a.name+seed)-hash(b.uid+':'+b.name+seed))
  const sessions=[...new Set(slots.filter(v=>v!==11))].map(v=>Training.name(v))
  const activity=sessions.join(' · ')||(slots.length?'휴식':'훈련장 풍경')
  const rest=slots.length>0&&slots.every(v=>[10,11,12].includes(v))
  const game=fixture?fixture.sides.map(team=>team.name).join(' vs '):isMatch?'경기 일정 · 상대 미확인':'경기장 풍경'
  return {today,isMatch,club,seed,fixture,game,activity,people,rest,rehab,keepers,outfield}
 }
 function cast(model,night){
  const {seed,fixture,keepers,outfield,rehab,rest}=model
  const people=[]
  function add(kind,person,role,line,hint=false){
   const name=person.name
   const id=String(person.uid??person.handle??name)
   const key=kind+':'+id
   people.push({name,kind,key,role,line,hint,seed:hash(id),uid:person.uid})
  }
  if(!night){
   const drill=[
    '신입한테 버스 맨 앞이 명당이라고 했어요. 감독님 자리라는 얘긴 안 했고요.',
    '우리 한 번에 터치 두 번만 하기로 한 거 맞지? 세 번부터는 내기야.',
    '감독님, 어제 배운 거 지금 해 볼 테니까 딱 한 번만 봐 주세요.',
    '공 좀 천천히 줘! 방금 물 마시다 뛰어왔는데.',
    '콘 맞힌 사람은 훈련 끝나고 공 다 주워 가기. 콜?',
    '오늘도 저쪽 팀에 발 빠른 선수들만 몰아 주신 건 아니죠?'
   ]
   const arrival=outfield.length>4?outfield.at(-1):null
   const training=arrival?outfield.slice(0,-1):outfield
   const field=training.slice(0,rest?4:8)
   field.forEach((p,i)=>{
    const m=p.management
    const focus=m?.training?.focus_hint
    const role=[p.position||'필드 선수',focus&&focus!=='없음'?'개인 훈련 '+focus:null,m?.condition_pct!=null?'체력 '+m.condition_pct+'%':null].filter(Boolean).join(' · ')
    const line=rest?'오늘은 속도를 좀 낮추고 몸만 가볍게 풀려고요.':m?.condition_pct<75&&m?.condition_pct!=null?'다리가 조금 무겁네요. 물 한 모금만 마시고 갈게요.':
      i===0&&arrival?drill[0]:pick(drill.slice(1),seed+i)
    add('field',p,role,line,i===0)
   })
   if(arrival)add('arrival',arrival,'훈련장 입구','다음에 버스 탈 때는 맨 앞에 앉아야지. 거기가 명당이래요.',true)
   if(!rest&&training[8])add('slalom',training[8],'드리블 훈련','마지막 기둥만 지나면 되는데, 거기서 꼭 발이 꼬이더라고요.')
   if(!rest&&training[9])add('gym',training[9],'실내 훈련','밖에서 골이 들어갈 때마다 속도를 한 칸씩 올리고 있어요.')
   if(keepers.length)add('keeper',pick(keepers,seed),'골키퍼',rest?'오늘은 스트레칭만 하고 장갑을 손질할 거예요.':'마지막 한 번이라며! 아까부터 마지막만 열 번이야.',true)
   if(rehab.length){
    const p=pick(rehab,seed),r=p.management.medical.recovery_hint
    add('patient',p,[r.stage_hint||'회복',r.type_name_hint,'추정'].filter(Boolean).join(' · '),'공 차는 소리가 여기까지 들려요. 얼른 저 잔디 위로 돌아가고 싶네요.',true)
   }
   add('doctor',{name:'팀 닥터'},'재활실',rehab.length?'훈련장에 들어가고 싶은 마음은 알겠지만 순서가 있죠.':'다들 물병은 하나씩 챙겼죠?')
   add('coach',{name:'코치'},'코칭 스태프',rest?'오늘은 무리 금지! 가볍게 풀고 먼저 들어가.':'시선은 공을 받기 전에 들어야지. 다시 한 번 해 보자!',!field.length)
  }else{
   const team=fixture?.lineup?.filter(p=>p.played&&p.name)||[]
   const arrivals=team.length?team:[...outfield,...keepers]
   const away=fixture?.us===1
   const captain=arrivals.find(p=>p.uid===outfield.at(-1)?.uid)||arrivals[0]
   if(captain){
    const role=team.length?'경기 출전 명단':'선수단'
    add('player',captain,role,away?'오늘은 버스 맨 앞자리 비워 두려고요. 지난번에 감독님이랑 눈이 마주쳐서요.':'제가 맨 앞에 앉으니까 버스가 조용해지더라고요. 그때 감독님이 타셨어요.',true)
    for(const p of arrivals.filter(p=>p!==captain).slice(0,15)){
     add('passenger',p,role,pick(['비 오는 날엔 팬들 목소리가 더 크게 울려요.','저기 머플러 흔드는 꼬마, 원정에서도 봤는데!',away?'이어폰 챙겼지? 오늘 버스에서 들을 노래 골라 왔어.':'버스에 이어폰 두고 내린 거 아니겠지?','저쪽에 사인하러 가야겠어요.'],seed+hash(p.uid)))
    }
   }
   const fans=art.fans.filter(f=>f.role==='fan')
   const press=art.fans.filter(f=>f.role==='press')
   const supporter=(i,kind,text)=>{
    if(fans.length<=i)return
    const f=fans[(seed+i)%fans.length]
    add(kind,f,'SNS 팬 · @'+f.handle,text,true)
   }
   supporter(0,'pub',away?'선수단 버스 출발하면 우리도 역으로 가자. 원정석에서 봐!':captain?'저기 버스에서 내린 '+captain.name+' 좀 봐. 뒤에서 다들 웃고 있는데?':'오늘은 펍에 빈자리가 하나도 없어서 여기까지 나왔어요.')
   if(press.length){
    const p=pick(press,seed)
    add('press',p,'현장 기자 · @'+p.handle,captain?'기사 제목은 정했어요. “버스에서 감독 자리를 뺏은 선수.”':'우산 좀 내려 주세요. 지금 셔터 누르려던 참인데!',true)
   }
   supporter(1,'stall','지난번엔 아들 것만 샀는데, 오늘은 제 머플러도 하나 장만했어요.')
   supporter(2,'stand',team.length?'오늘은 '+team[0].name+' 유니폼을 입고 왔어요. 이거 입으면 왠지 마음이 놓여요.':'전철에서부터 응원가를 불렀더니 벌써 목이 갔네.')
   if(!people.length)add('stall',{name:'머플러 가게'},'경기장 앞','우산이랑 머플러, 여기 있어요!',true)
  }
  return people
 }
 function close(){
  clearTimeout(timer)
  if(active){active.destroy();active=null}
 }
 function assets(bundle){
  clearTimeout(timer)
  loading=false
  if(!['cobham','bridge','bus'].every(k=>typeof bundle?.[k]==='string')||!Array.isArray(bundle?.fans))return
  art={fans:bundle.fans}
  for(const key of ['cobham','bridge','bus']){
   const image=new Image()
   image.src='data:image/webp;base64,'+bundle[key]
   art[key]=image
  }
  if(page==='world')open()
 }
 function retry(){
  loading=false
  if(page!=='world')return
  $('page').innerHTML='<div class="cw-empty">World 배경을 불러오지 못했습니다. <button type="button">다시 시도</button></div>'
  $('page').querySelector('button').onclick=open
 }
 function open(){
  close()
  const root=$('page')
  if(!art){
   root.innerHTML='<div class="cw-empty">경기장 조명을 켜고 있습니다…</div>'
   if(!window.chrome?.webview){retry();return}
   timer=setTimeout(retry,8000)
   if(!loading){loading=true;window.chrome.webview.postMessage('world-art')}
   return
  }
  root.innerHTML=templates
  const find=sel=>root.querySelector(sel)
  const panel=find('.cw-panel'),places=[...root.querySelectorAll('.cw-place')],stage=find('.cw-stage')
  const voices=find('.cw-voices'),next=find('.cw-next'),follow=find('.cw-follow')
  const marks=find('.cw-marks'),motion=find('.cw-motion')
  let scene,model,selected,buttons,current,actors
  function speak(a){
   if(!a)return
   selected=a
   for(const [person,b] of buttons)b.setAttribute('aria-pressed',String(a===person))
   find('.cw-who h3').textContent=a.name
   find('.cw-role').textContent=a.role
   find('.cw-line').textContent=a.line
   find('.cw-face span').innerHTML=face(a,true)
   scene.portrait(a,find('.cw-face canvas'))
  }
  function place(){
   const w=stage.clientWidth,h=stage.clientHeight
   if(!h)return
   const margin=w<570?44:63
   for(const [a,b] of buttons){
    const pos=a.pos
    if(b.hidden===!!pos)b.hidden=!pos
    if(!pos)continue
    const x=Math.max(margin,Math.min(w-margin,pos.x/1600*w))
    const y=Math.max(35,(pos.y-pos.h)*h/900)
    b.style.transform='translate('+Math.round(x)+'px,'+Math.round(y)+'px) translateX(-50%)'
    const size=Math.round(pos.h/900*h)
    if(b.hitSize!==size){
     b.style.height=size+'px'
     b.style.width=Math.round(size*.53)+'px'
     b.hitSize=size
    }
   }
  }
  function modes(){
   panel.classList.toggle('cw-plain',quiet)
   panel.classList.toggle('cw-paused',paused)
   for(const [b,label] of [[marks,quiet?'말풍선 표시':'말풍선 숨기기'],[motion,paused?'움직임 재생':'움직임 멈추기']]){
    b.setAttribute('aria-label',label)
    b.title=label
   }
   scene.pause(paused)
  }
  function visit(night){
   const key=selected?.key
   scene?.destroy()
   current=night
   const {today,fixture,game,isMatch,club,activity}=model
   const date=night&&fixture?fixture.date:today
   panel.classList.toggle('cw-evening',night)
   places.forEach((b,i)=>b.setAttribute('aria-pressed',String(i===Number(night))))
   follow.setAttribute('aria-pressed',String(manual===null))
   follow.textContent=manual===null?'자동 전환':'장면 고정'
   follow.title=manual===null?'현재 장소에 고정':'저장본의 경기 일정에 맞춰 자동 전환'
   const month=Number(date?.slice(5,7)||8)
   const winter=month===12||month<=2
   const rain=night&&!winter
   find('.cw-weather span').textContent=winter?'눈':rain?'비':'맑음'
   find('.cw-weather').classList.toggle('cw-winter',winter)
   find('.cw-date').textContent=date?.replaceAll('-','.')||'날짜 미확인'
   find('.cw-activity').textContent=night?[fixture&&!isMatch?'최근 경기':null,game,fixture?.us===1?'원정 출발':'선수단 도착'].filter(Boolean).join(' · '):
    [club,activity,!model.people.length?'저장 명단 대기':null].filter(Boolean).join(' · ')
   const background=find('.cw-art')
   background.src=(night?art.bridge:art.cobham).src
   background.alt=night?'스탬퍼드 브리지 앞 선수단 버스와 팬들':'코밤 훈련장과 재활실'
   actors=cast(model,night)
   buttons=new Map()
   voices.replaceChildren()
   for(const a of actors){
    const b=document.createElement('button')
    b.type='button';b.className='cw-talk'+(a.hint?' cw-hint':'')
    b.setAttribute('aria-label',a.name+' · '+a.role)
    b.innerHTML='<span class="cw-speech" aria-hidden="true"><i></i><i></i><i></i><span></span></span>'
    b.querySelector('span span').textContent=a.name
    b.onclick=()=>speak(a)
    buttons.set(a,b)
    voices.append(b)
   }
   scene=WorldScene.mount(find('.cw-air'),art.bus,actors,{night,winter,rain,paused,rest:model.rest,away:fixture?.us===1},place)
   modes()
   speak(actors.find(a=>a.key===key&&a.pos)||actors.find(a=>a.pos&&a.hint)||actors[0])
   refreshFaces()
  }
  function refreshFaces(){
   scene.faces(Faces.cutout,a=>{
    if(a===selected)scene.portrait(a,find('.cw-face canvas'))
   })
  }
  function update(){
   model=data(save,squad)
   if(model.today!==lastDate){manual=null;lastDate=model.today}
   visit(manual??model.isMatch)
  }

   places.forEach((b,i)=>b.onclick=()=>{manual=!!i;visit(manual)})
   follow.onclick=()=>{manual=manual===null?current:null;visit(manual??model.isMatch)}
   marks.onclick=()=>{quiet=!quiet;modes()}
   motion.onclick=()=>{paused=!paused;modes()}
   next.onclick=()=>{
    const available=actors.filter(a=>a.pos)
    if(available.length)speak(available[(available.indexOf(selected)+1)%available.length])
   }
  const reduce=e=>{if(e.matches){paused=true;modes()}}
  reduced.addEventListener('change',reduce)
  active={update,refreshFaces,destroy(){scene?.destroy();reduced.removeEventListener('change',reduce)}}
  update()
 }
 return {open,close,assets,update:()=>active?.update(),refreshFaces:()=>active?.refreshFaces()}
})()
