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
  <button type="button" class="cw-preview" hidden></button>
  <label class="cw-drills" hidden>
   <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="2" y="5" width="20" height="14" rx="2"/><path d="M12 5v14M2 9h3v6H2m20-6h-3v6h3"/><circle cx="12" cy="12" r="3"/></svg>
   <select aria-label="훈련 장면 미리보기"></select>
   <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8"><path d="m3 6 5 5 5-5"/></svg>
  </label>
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
 const visits=new Map()
 let lastScope='',otherMatch=false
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
  const keepers=healthy.filter(p=>p.profile?.positions?.GK>=15||/^(GK|골키퍼)/i.test(p.position)||p.uid!=null&&fixtures[0]?.lineup?.some(a=>a.uid===p.uid&&a.starting_slot==='GK'))
  const outfield=healthy.filter(p=>!keepers.includes(p)).sort((a,b)=>hash(a.uid+':'+a.name+seed)-hash(b.uid+':'+b.name+seed))
  const sessions=[...new Set(slots.filter(v=>v!==11))].map(v=>Training.name(v))
  const activity=sessions.join(' · ')||(slots.length?'휴식':'훈련장 풍경')
  const game=fixture?fixture.sides.map(team=>team.name).join(' vs '):isMatch?'경기 일정 · 상대 미확인':'경기장 풍경'
  const drill=WorldDrills.schedule(slots,isMatch)
  const opposite=fixture&&fixtures.find(g=>g.us===1-fixture.us&&g.lineup?.some(p=>p.played))
  const scope=JSON.stringify([s?.club_id,club,s?.terraces?.archive?.branch??s?.source,today])
  return {today,isMatch,club,seed,fixture,game,activity,people,drill,rehab,keepers,outfield,opposite,scope,roster:s?.terraces?.social_roster,packing:slots.includes(12)}
 }
 function cast(model,night){
  const {seed,fixture,keepers,outfield,rehab}=model
  const people=[]
  function add(kind,person,role,line,hint=false){
   const name=person.name
   const id=String(person.uid??person.handle??name)
   const key=kind+':'+id
   people.push({name,kind,key,role,line,hint,seed:hash(id),uid:person.uid})
  }
  if(!night){
   if(model.drill==='rest'){
    add('grounds',{name:'잔디 관리사'},'휴식일 · 피치 관리','선수들이 쉬는 날엔 제가 제일 많이 뛰어요. 오늘 줄은 꽤 반듯하죠?',true)
    return people
   }
   const lines=[
    '신입한테 버스 맨 앞이 명당이라고 했어요. 감독님 자리라는 얘긴 안 했고요.',
    '우리 한 번에 터치 두 번만 하기로 한 거 맞지? 세 번부터는 내기야.',
    '감독님, 어제 배운 거 지금 해 볼 테니까 딱 한 번만 봐 주세요.',
    '공 좀 천천히 줘! 방금 물 마시다 뛰어왔는데.',
    '콘 맞힌 사람은 훈련 끝나고 공 다 주워 가기. 콜?',
    '오늘도 저쪽 팀에 발 빠른 선수들만 몰아 주신 건 아니죠?'
   ]
   const {drill}=model
   const withGoal=['pass','corner','finish','wide'].includes(drill)
   const quiet=['warmup','travel','recovery'].includes(drill)
   const training=WorldDrills.lineup(drill,quiet?[...outfield,...keepers]:outfield)
   const field=training.slice(0,WorldDrills.capacity[drill])
   const calls={
    corner:['제가 팔 들면 움직이세요. 먼저 뛰면 다 들켜요.','짧게 줄 거면 눈만 한 번 깜빡여 줘.'],
    finish:['오늘은 한 번에 때려 볼게요. 어제는 한 번 더 잡다가 각이 다 닫혔어요.','뛰는 발 보이면 바로 밀어 줄게. 발밑 말고 한 발 앞으로!','먼저 찬 사람이 돌아서 오면 그때 제 차례예요.'],
    wide:['공은 제가 잠깐 잡고 있을게요. 바깥으로 돌아 나갈 때까지요.','제 발소리 들리면 그때 내줘. 그 전에 주면 따라잡기 힘들어!','먼저 들어가면 수비도 같이 와요. 저는 한 박자 더 기다릴게요.'],
    press:['발밑으로 오면 바로 내줘야 해요. 여기선 두 번째 터치가 사치라니까요.','가운데 보고 옆으로 줄게요. 눈치 못 챘겠죠?','공 뺏기면 제가 술래예요. 패스 좀 살살 주세요.'],
    sprint:['돌아올 땐 옆길로! 뒤에 뛰어오는 친구랑 또 부딪힐 뻔했어요.','먼저 출발한 친구를 딱 한 발 차이로 잡는 게 목표예요.'],
    recovery:['오늘은 옆 사람이랑 얘기할 수 있는 속도로만 걷기로 했어요.','갈 때는 제 얘기, 돌아올 때는 저 친구 얘기예요.','다리 좀 풀고 물 한 모금만 마실게요.'],
    warmup:['몸이 풀리면 그때 속도를 올릴게요.','걸으면서 오늘 훈련 얘기부터 좀 하려고요.'],
    travel:['유니폼, 축구화, 충전기… 잠깐, 제 가방 어디 갔죠?','바퀴 소리만 들어도 이제 누구 가방인지 알아요.','제 건 가벼워요. 저 옆에 있는 게 공 가방이거든요.']
   }[drill]||lines
   const roles={finish:['마무리','패스 공급'],wide:['측면 연계','오버래핑','문전 침투'],corner:['코너킥 키커']}[drill]||[]
   field.forEach((p,i)=>{
    const m=p.management
    const focus=m?.training?.focus_hint
    const role=[roles[i]||p.position||WorldDrills.names[drill],focus&&focus!=='없음'?'개인 훈련 '+focus:null,m?.condition_pct!=null?'체력 '+m.condition_pct+'%':null].filter(Boolean).join(' · ')
    const line=m?.condition_pct<75&&m?.condition_pct!=null&&!quiet?'다리가 조금 무겁네요. 물 한 모금만 마시고 갈게요.':calls[i%calls.length]
    add('field',p,role,line,i===0)
   })
   if(drill==='pass'&&training[10])add('arrival',training[10],'훈련장 입구','다음에 버스 탈 때는 맨 앞에 앉아야지. 거기가 명당이래요.',true)
   if(drill==='pass'&&training[8])add('slalom',training[8],'드리블 훈련','마지막 기둥만 지나면 되는데, 거기서 꼭 발이 꼬이더라고요.')
   if(!quiet&&training[9])add('gym',training[9],'실내 훈련','밖에서 골이 들어갈 때마다 속도를 한 칸씩 올리고 있어요.')
   if(withGoal&&keepers.length)add('keeper',pick(keepers,seed),'골키퍼','마지막 한 번이라며! 아까부터 마지막만 열 번이야.',true)
   if(rehab.length){
    const p=pick(rehab,seed),r=p.management.medical.recovery_hint
    add('patient',p,[r.stage_hint||'회복',r.type_name_hint,'추정'].filter(Boolean).join(' · '),'공 차는 소리가 여기까지 들려요. 얼른 저 잔디 위로 돌아가고 싶네요.',true)
   }
   add('doctor',{name:'팀 닥터'},'재활실',rehab.length?'훈련장에 들어가고 싶은 마음은 알겠지만 순서가 있죠.':'다들 물병은 하나씩 챙겼죠?')
   const advice={press:'둘 다 공만 쫓으면 반대편이 비어! 한 명은 길을 막아 줘.',wide:'바깥쪽 기다려! 안에 들어오는 친구는 마지막에 한 번만 더 보고.',finish:'공 내주고 나면 그 자리에 서 있지 말고 한 번 더 들어가!',travel:'이름표부터 확인해. 지난번엔 장갑만 두 가방이었잖아.',sprint:'콘까지는 전력으로! 돌아올 땐 바깥으로 크게 돌아와.'}
   add('coach',{name:'코치'},'코칭 스태프',advice[drill]||(quiet?'오늘은 무리 금지! 가볍게 풀고 먼저 들어가.':'시선은 공을 받기 전에 들어야지. 다시 한 번 해 보자!'),drill==='corner'||!field.length)
  }else{
   const seen=new Set()
   const team=(fixture?.us===0||fixture?.us===1?fixture.lineup||[]:[]).filter(p=>{
    if(!p.played||!p.name)return false
    const id=String(p.uid??p.name)
    if(seen.has(id))return false
    seen.add(id)
    return true
   })
   const away=fixture?.us===1
   team.forEach((p,i)=>add(i?'passenger':'player',p,'경기 출전 명단',pick([
    '저쪽에 아는 얼굴이 보이네요. 지난 원정 때도 왔던 분인데!',
    '오늘은 저 머플러가 유난히 눈에 띄네요.',
    away?'이어폰 챙겼지? 오늘 버스에서 들을 노래 골라 왔어.':'버스에 이어폰 두고 내린 거 아니겠지?',
    '감독님, 제 가방에 팬이 만들어 준 배지 보셨어요?'
   ],seed+hash(p.uid??p.name)),!i))
   const roster=model.roster??art.fans
   const fans=roster.filter(f=>f.role==='fan')
   const press=roster.filter(f=>f.role==='press')
   const supporter=(i,kind,text)=>{
    if(fans.length<=i)return
    const f=fans[(seed+i)%fans.length]
    add(kind,f,'SNS 팬 · @'+f.handle,text,true)
   }
   supporter(0,'pub',away?'선수단 버스 출발하면 우리도 역으로 가자. 원정석에서 봐!':team.length?'얘기 좀 잠깐 멈춰 봐. 저쪽에서 무슨 소리 안 들려?':'오늘은 펍에 빈자리가 하나도 없어서 여기까지 나왔어요.')
   if(press.length){
    const p=pick(press,seed)
    add('press',p,'현장 기자 · @'+p.handle,team.length?'오늘은 선수랑 관중이 한 화면에 들어오면 좋겠는데.':'여기서 보면 가로등 불빛이 길에 쫙 비쳐요.',true)
   }
   supporter(1,'stall','지난번엔 아들 것만 샀는데, 오늘은 제 머플러도 하나 장만했어요.')
   supporter(2,'stand',team.length?'오늘은 '+team[0].name+' 유니폼을 입고 왔어요. 이거 입으면 왠지 마음이 놓여요.':'전철에서부터 응원가를 불렀더니 벌써 목이 갔네.')
   if(!press.length)add('press',{name:'사진 기자'},'현장 기자','여기서 찍으면 경기장 간판까지 딱 들어와요.')
   add('child',{name:'꼬마 팬'},'안전선 앞','나도 이제 내 머플러가 있어요. 뒤집어 들진 않았죠?')
   add('parent',{name:'아이와 온 팬'},'안전선 앞','어제부터 여기가 제일 잘 보이는 자리라며 노래를 부르더라고요.')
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
  if(!['cobham','bridge','bus'].every(k=>typeof bundle?.[k]==='string'&&bundle[k])||!Array.isArray(bundle?.fans))return retry()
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
  $('page').innerHTML='<div class="cw-empty" role="alert">World 배경을 불러오지 못했습니다. <button type="button">다시 시도</button></div>'
  $('page').querySelector('button').onclick=open
 }
 function open(){
  close()
  const root=$('page')
  if(!art){
   root.innerHTML='<div class="cw-empty" role="status">경기장 조명을 켜고 있습니다…</div>'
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
  const preview=find('.cw-preview'),choice=find('.cw-drills select')
  let scene,model,selected,buttons,current,actors,sceneId,practicePreview=''
  function remember(){
   if(!scene)return
   if(!current){visits.set(sceneId,scene.snapshot());return}
   const roster=actors.filter(a=>a.kind==='player'||a.kind==='passenger').map(({uid,name,key,role,line,hint,seed,kind})=>({uid,name,key,role,line,hint,seed,kind}))
   visits.set(sceneId,{...scene.snapshot(),roster,selection:selected?.key,dialog:find('.cw-line').textContent})
  }
  function speak(a){
   if(!a)return
   selected=a
   for(const [person,b] of buttons)b.setAttribute('aria-pressed',String(a===person))
   find('.cw-who h3').textContent=a.name
   find('.cw-role').textContent=a.role
   find('.cw-line').textContent=a.aside||a.line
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
    const x=Math.max(14,Math.min(w-14,pos.x/1600*w))
    const y=Math.max(35,(pos.y-pos.h)*h/900)
    b.style.transform='translate('+x.toFixed(2)+'px,'+y.toFixed(2)+'px) translateX(-50%)'
    const shift=Math.round(Math.max(margin,Math.min(w-margin,x))-x)
    if(shift!==b.shift){b.shift=shift;b.style.setProperty('--shift',shift+'px')}
    if(Boolean(a.aside)!==b.story){b.story=!!a.aside;b.classList.toggle('cw-story',b.story)}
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
   remember()
   if(lastScope!==model.scope){visits.clear();lastScope=model.scope}
   if(!night||!model.opposite)otherMatch=false
   const fixture=otherMatch?model.opposite:model.fixture
   const {today,club,activity}=model
   const date=night&&fixture?fixture.date:today
   const seed=night?hash(String(date)+club):model.seed
   const game=otherMatch?fixture.sides.map(team=>team.name).join(' vs '):model.game
   preview.hidden=!night||!model.opposite
   preview.textContent=otherMatch?'원래 경기로':fixture?.us===1?'최근 홈 보기':'최근 원정 보기'
   preview.setAttribute('aria-pressed',String(otherMatch))
   choice.parentElement.hidden=night
   const count=model.outfield.length
   const normal=WorldDrills.fit(model.drill,count)
   if(night||practicePreview===normal||WorldDrills.minimum[practicePreview]>count)practicePreview=''
   const drill=practicePreview||normal
   if(!night){
    const label=WorldDrills.names
    choice.replaceChildren(new Option('일정 · '+label[normal],''))
    for(const [value,name] of Object.entries(label)){
     if(value!==normal&&WorldDrills.minimum[value]<=count)choice.add(new Option('미리보기 · '+name,value))
    }
    choice.value=practicePreview
    choice.parentElement.classList.toggle('cw-demo',!!practicePreview)
   }
   const id=JSON.stringify([model.scope,night,night?[date,fixture?.id,fixture?.us]:drill])
   let previous=visits.get(id)
   const key=night?previous?.selection:sceneId===id?selected?.key:null
   sceneId=id
   scene?.destroy()
   current=night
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
   actors=cast({...model,fixture,seed,drill},night)
   // A mid-visit data refresh may reorder the lineup. Keep the current
   // procession intact and use the latest face pack for those same people.
   if(previous?.roster?.length)actors=[...previous.roster,...actors.filter(a=>a.kind!=='player'&&a.kind!=='passenger')]
   const hasTeam=night&&actors.some(a=>a.kind==='player')
   if(hasTeam&&!previous?.roster?.length)previous=null
   find('.cw-activity').textContent=night?[fixture&&date!==today?'최근 경기':null,game,hasTeam?(fixture.us===1?'원정 출발':'선수단 도착'):null].filter(Boolean).join(' · '):
    [club,practicePreview?WorldDrills.names[drill]+' 미리보기':activity,!model.people.length?'저장 명단 대기':null].filter(Boolean).join(' · ')
   const background=find('.cw-art')
   background.src=(night?art.bridge:art.cobham).src
   background.alt=night?'스탬퍼드 브리지 앞 선수단 버스와 팬들':'코밤 훈련장과 재활실'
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
   const packing=!practicePreview&&model.packing&&drill!=='travel'
   scene=WorldScene.mount(find('.cw-air'),art.bus,actors,{night,winter,rain,paused,previous,seed,drill,packing,away:fixture?.us===1,bridge:art.bridge},place)
   modes()
   speak(actors.find(a=>a.key===key&&(a.pos||night))||actors.find(a=>a.pos&&a.hint)||actors.find(a=>a.pos))
   if(night&&selected?.key===key&&previous?.dialog)find('.cw-line').textContent=previous.dialog
   refreshFaces()
  }
  function refreshFaces(){
   scene.faces(Faces.cutout,a=>{
    if(a===selected)scene.portrait(a,find('.cw-face canvas'))
   })
  }
  function update(){
   model=data(save,squad)
   if(model.today!==lastDate||model.scope!==lastScope){manual=null;practicePreview='';otherMatch=false;lastDate=model.today}
   visit(manual??model.isMatch)
  }

   preview.onclick=()=>{otherMatch=!otherMatch;visit(true)}
   choice.onchange=()=>{practicePreview=choice.value;visit(false)}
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
  active={update,refreshFaces,destroy(){remember();scene?.destroy();reduced.removeEventListener('change',reduce)}}
  update()
 }
 return {open,close,assets,update:()=>active?.update(),refreshFaces:()=>active?.refreshFaces()}
})()
