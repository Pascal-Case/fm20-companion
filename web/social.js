'use strict'

// Only the active native table carries this verified local history.
const Stands=(()=>{
 const lookup=(f,group='stories')=>{
  const c=save?.terraces?.[group]?.[f.id],us=f.sides[f.us],them=f.sides[1-f.us]
  return c?.event===`${f.date}-m-${f.id}-${them.id}-${us.score}-${them.score}`?c:null
 }
 function brief(c){
  return c?`<div class="stand-note"><b>${esc(c.title)}</b> ${esc(c.text)}</div>`:''
 }
 function rematch(pair){
  const c=lookup(pair.current,'echoes')
  return c?.evidence[0]===pair.previous.id?brief(c):''
 }
 function award(s,year){
  const awards=s?.terraces?.awards
  if(!awards)return ''
  const y=year==='all'?Object.keys(awards).sort().at(-1):year
  const card=awards[y]
  return card?`<section class="stand-note stand-award"><b>올해의 박제 · ${esc(y)}/${String(+y+1).slice(-2)}</b> ${esc(card.title)}<br>${esc(card.lines[0].name)} “${esc(card.lines[0].text)}”<br>${esc(card.lines[1].name)} “${esc(card.lines[1].text)}”</section>`:''
 }
 function paper(f){
  const year=Number(f.date.slice(0,4))-(f.date.slice(5,7)<'07'?1:0)
  const card=save?.terraces?.awards?.[year]
  if(!card||card.evidence.at(-1)!==f.id||card.lines[1].date!==f.date)return ''
  return `<div class="stand-print"><b>올해의 박제</b> ${esc(card.title)} · ${esc(card.lines[1].text)}</div>`
 }
 return {result:f=>brief(lookup(f)),rematch,award,paper}
})()

const Social=(()=>{
 let model=null, serial=0, active=null, revision=null, error='', tab='all', author='', event='', limit=5
 let timelineSource='',restoreTop=null, saving=null,notice=''
 let pending=null,archived=null,featured=null,away=false,expanded=false
 const replies=new Set(), liked=new Set()
 const svg=(paths,cls='')=>`<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`
 const comment=svg('<path d="M21 11a9 9 0 0 1-9 9H4l1.8-3.8A9 9 0 1 1 21 11Z"/>')
 const heart=svg('<path d="M12 21 3.7 13C-2 6.5 6 0 12 6.4 18 0 26 6.5 20.3 13Z"/>')
 const check=svg('<circle cx="12" cy="12" r="11" fill="currentColor" stroke="none"/><path d="m7 12 3 3 7-7" stroke="var(--base)" stroke-width="2.4"/>','so-official')
 const reload=svg('<path d="M20 5v6h-6M20 11a8 8 0 1 0-1 6"/>')
 const storyLabel={lineup:'예상 선발',rumour:'이적설',manager:'감독 여론'}
 const subject=e=>e.story?storyLabel[e.story.kind]+(e.story.kickoff?' · '+fmtDate(e.story.kickoff):e.story.kind==='rumour'?' · '+e.players[0].name:''):e.game?e.game.opponent+'전':e.transfer?e.players[0].name+' · '+({welcome:'영입',return:'임대 복귀',goodbye:'이별'})[e.transfer]:'주간 훈련'
 const reporter=e=>fanBy(({lineup:'teamdesk',rumour:'marketdesk',manager:'clubcolumn'})[e.story?.kind])
 const role=f=>({press:'가상 기자',rival:'라이벌 팬',legend:'가상 레전드'})[f.role]||'가상 팬'
 const title=e=>({welcome:'WELCOME',return:'WELCOME BACK',goodbye:'THANK YOU'})[e.transfer]
 const handle=e=>e.logo===630?'ChelseaFC':'Club_'+(e.logo||save?.club_id||'Official')
 const fanBy=id=>model?.fans.find(f=>f.handle===id)
 const clubAvatar=e=>`<span class="so-ava">${badge('clubs',e.logo,0)}</span>`
 function avatar(f){
  return `<span aria-hidden="true" class="so-ava so-avatar-${model.fans.findIndex(x=>x.handle===f.handle)%5}">${esc(f.name[0])}</span>`
 }
 function request(){
  const revision=save?.imported_unix_ms
  if(!revision||!window.chrome?.webview||offline||active)return
  const id=++serial
  active={id}
  error=''
  if(!model)paint()
  window.chrome.webview.postMessage({social:'feed',id,revision})
 }
 function savePreferences(version,settings){
  if(saving||version!==model?.version||revision!==save?.imported_unix_ms)return SocialSettings.state('저장본이 변경됐습니다. 설정을 다시 열어 주세요.')
  saving={id:++serial,version}
  SocialSettings.state('저장 중…',true)
  window.chrome.webview.postMessage({social:'preferences',id:saving.id,revision,branch:version,settings})
 }
 function open(){
  if(revision!==save?.imported_unix_ms){
   const source=save?.source&&save?.club_id?JSON.stringify([save.club_id,save.terraces?.archive?.branch??save.source]):''
   const same=source&&source===timelineSource
   restoreTop=same&&$('page').querySelector('.so-wrap')?restoreTop??$('page').scrollTop:null
   timelineSource=source
   revision=save?.imported_unix_ms
   model=null;active=null;archived=null;away=false;expanded=false;error='';notice='';saving=null;SocialSettings.close()
   if(!same){
    tab='all';author='';event='';limit=5
    replies.clear();liked.clear()
   }
  }
  if(!revision||!window.chrome?.webview||offline){
   $('page').innerHTML=`<section class="setup"><h1>구단 SNS</h1><p>경기나 훈련 기록이 있는 게임을 저장하면 이곳에 구단 소식이 표시됩니다.</p>${checkSource}</section>`
   return
  }
  if(active||model)paint()
  if(!active)request()
 }
 function receive(v){
  if(saving&&v.id===saving.id){
   const version=saving.version
   saving=null
   if(v.error)return SocialSettings.state(v.error)
   if(!v.saved||version!==model?.version||revision!==save?.imported_unix_ms)return SocialSettings.close()
   model.settings=v.settings;model.fans=v.fans
   if(save.terraces&&v.roster)save.terraces.social_roster=v.roster
   notice='설정을 저장했습니다. 새 소식부터 적용됩니다.'
   SocialSettings.close()
   if(active)active.reload=true
   if(page==='social')paint()
   return
  }
  if(v.updated!=null){
   if(page!=='social'||v.updated!==revision||revision!==save?.imported_unix_ms)return
   if(v.error){error=v.error;paint();return}
   if(active)active.reload=true
   else request()
   return
  }
  if(!active||v.id!==active.id)return
  const {reload,original}=active
  active=null
  if(revision!==save?.imported_unix_ms)return
  if(original){
   if(v.version===model?.version&&v.original?.event.key===original){
    archived=v.original
    select(original)
   }else{
    error=v.error||'현재 기록에서 원문을 찾지 못했습니다.'
    if(page==='social')paint()
   }
   if(reload&&page==='social')request()
   else resolveVisit()
   return
  }
  if(v.error)error=v.error
  else {
   model=v
   Community.receive(v.community)
   if(event&&archived?.event.key!==event&&!v.threads.some(t=>t.event.key===event))event=''
   if(author&&!fanBy(author))author=''
   const alias=save?.terraces?.alias,chair=fanBy('deckchair')
   if(alias&&chair)chair.name=alias
  }
  if(page==='social'){
   paint()
   if(restoreTop!=null)$('page').scrollTop=restoreTop
   if(reload)request()
  }
  restoreTop=null
  if(!error)resolveVisit()
 }
 const idButton=(f)=>`<button class="so-user" data-so-author="${esc(f.handle)}"><b>${esc(f.name)}</b> <small>@${esc(f.handle)}</small>${f.role==='press'||f.role==='rival'||f.role==='legend'?`<span class="so-kind so-${f.role}">${role(f)}</span>`:''}</button>`
 function storyArt(e){
  const s=e.story
  if(s.kind==='lineup'){
   const lines=[[],[],[],[],[]]
   e.players.forEach((p,i)=>{
    const slot=s.slots[i]
    const row=slot==='GK'?4:/^(DM|WB|M)/.test(slot)?2:slot.startsWith('D')?3:slot.startsWith('AM')?1:0
    lines[row].push({p,slot,i})
   })
   const left=({slot})=>slot.endsWith('CL')?-1:slot.endsWith('CR')?1:slot.endsWith('L')?-2:slot.endsWith('R')?2:0
   const spot=({p,slot,i})=>`<div class="so-spot ${i===s.contest?'so-pick':''}" title="${esc(p.name)}">${face(p)}${iconShirt(0)}<small>${esc(slot)}</small><strong>${esc(p.name.split(' ').at(-1))}</strong></div>`
   return `<div class="so-media so-prediction"><div class="so-top"><b>예상 선발 XI</b><small>${fmtDate(s.kickoff)} 경기 예정</small></div>
    <div class="so-field">${lines.filter(row=>row.length).map(row=>`<div>${row.sort((a,b)=>left(a)-left(b)).map(spot).join('')}</div>`).join('')}</div>
    <div class="so-contest">${s.alternative?`<b>선발 경쟁</b> ${esc(e.players[s.contest].name)} <small>vs</small> ${esc(s.alternative.name)}`:'최근 선발 기록에 따른 기자 예상'}</div></div>`
  }
  if(s.kind==='rumour'){
   const p=e.players[0]
   return `<div class="so-media so-move so-rumour">${face(p)}${iconShirt(0)}<div><b>이적설 · 미확인</b><h3>${esc(p.name)}</h3><small>최근 ${s.games}경기 중 선발 ${s.starts}회 · 가상 기자의 추측</small></div></div>`
  }
  return `<div class="so-media so-form"><div class="so-top"><b>감독 여론</b><small>공식전 기록 기반 · 가상 반응</small></div>
   <div><strong>${({backed:'유임 지지',divided:'의견 분분',out:'경질론 확산'})[s.mood]}</strong><div class="so-streak">${s.form.map(c=>`<span class="so-result-${esc(c)}">${({W:'승',D:'무',L:'패'})[c]}</span>`).join('')}</div></div></div>`
 }
 function artwork(e){
  if(e.story)return storyArt(e)
  const g=e.game
  if(g){
   const club=[e.club,e.logo], opp=[g.opponent,g.opponent_logo]
   const [home,away]=g.home?[club,opp]:[opp,club]
   const side=([name,logo],i)=>`<div>${badge('clubs',logo,i)}<span>${esc(name)}</span></div>`
   return `<div class="so-media"><div class="so-top"><b>FULL TIME</b><small>${esc(g.competition)}</small></div>
    <div class="so-match">${side(home,0)}<strong>${g.home?g.scored:g.conceded} – ${g.home?g.conceded:g.scored}</strong>${side(away,1)}</div>
    <div class="so-players">${e.players.map(p=>`<div>${face(p)}<span>${esc(p.name)} ${p.goals?`<b>${p.goals}골</b>`:''} ${p.assists?`<small>${p.assists}도움</small>`:''}</span></div>`).join('')}</div></div>`
  }
  if(e.transfer){
   const p=e.players[0]
   return `<div class="so-media so-move">${face(p)}${badge('clubs',e.logo,0)}<div><b>${title(e)}</b><h3>${esc(p.name)}</h3><small>${esc(e.club)} · 선수단 소식</small></div></div>`
  }
  return `<div class="so-media so-week"><div class="so-top"><b>TRAINING WEEK</b><small>${fmtDate(e.date)} 주간</small></div>
   <h3>${esc(e.sessions.join(' · ')||'이번 주 훈련 일정')}</h3><small>회복 세션 ${e.recovery}회${e.players.length?'　/　1군 선수 소개':''}</small>
   <div class="so-players">${e.players.map(p=>`<div>${face(p)}${iconShirt(0)}${esc(p.name)}</div>`).join('')}</div></div>`
 }
 function stamp(e){return `<small>${fmtDate(e.date)}</small>`}
 function like(key){
  return `<button data-so-like="${esc(key)}" aria-pressed="${liked.has(key)}">${heart} <span>${liked.has(key)?'좋아요 취소':'좋아요'}</span></button>`
 }
 function historical(handle,t){
  const f=fanBy(handle),name=t?.edition?.names?.[handle]||(!t?.edition&&f?.original)
  return f&&name?{...f,name}:f
 }
 function embed(q){
  if(!q)return ''
  const original=fanBy(q.author)
  if(!original)return ''
  const link=q.event&&(model.version||model.threads.some(t=>t.event.key===q.event))&&event!==q.event
  return `<blockquote class="so-embed" data-source="${esc(String(q.id))}">${idButton({...original,name:q.name})}<small>${fmtDate(q.date)} · 원문 인용</small><p>${esc(q.text)}</p>${link?`<button class="so-origin" data-line="${q.id}" data-so-origin="${esc(q.event)}">당시 소식 보기 →</button>`:''}</blockquote>`
 }
 function ballot(t){
  const e=t.event,p=model.analytics?.polls?.[e.key],out=p?.result
  const line=t.edition?.headline
  const heading=[...new Set([out?.summary,line].filter(Boolean))].join(' · ')
  const note=heading?`<div class="so-verdict">${esc(heading)}${out&&!out.official?' · 비공식 경기':''}</div>`:''
  if(!p||!p.labels.length)return note
  const n=p.counts.reduce((a,b)=>a+b,0)
  if(!n)return note
  const high=Math.max(...p.counts),tie=p.counts.filter(v=>v===high).length>1
  const closed=out||p.expired
  const status=out?'마감':p.expired?'판정 종료':e.story?.kind==='manager'?'팬 의견':'결과 대기'
  return `<section class="so-ballot" aria-label="가상 팬 투표"><div class="so-top"><b>${esc(p.question)}</b><small>${status}</small></div>
    ${p.labels.map((label,i)=>{
     const count=p.counts[i],share=count*100/n
     const hit=closed&&out?.pick===i
     return `<div class="so-option ${hit?'so-hit':''}"><i style="width:${share.toFixed(2)}%"></i><span>${esc(label)}${hit?' · 적중':''}${count===high?tie?' · 공동 1위':' · 1위':''}</span><b>${count}표 · ${Math.round(share)}%</b></div>`
    }).join('')}
    <small>가상 팬 ${n}명 참여${p.expired?' · 확인 가능한 경기 없음':''}</small>${note}</section>`
 }
 function pulse(){
  const a=model.activity
  if(!a)return ''
  const rows=a.trends.map(t=>`<div class="so-top"><b>${esc(t.name)}</b><small>${t.writers}명 · ${t.posts}개 글</small></div>`).join('')
  const m=a.meme
  return `${rows||m?`<section class="so-pulse"><h3>지금 팬들이 하는 얘기</h3>${rows}${m?`<details><summary>${esc(m.phrase)} · ${m.events}건</summary>${esc(m.text)}</details>`:''}</section>`:''}
   ${a.seasons.length?`<details class="so-usage"><summary>시즌별 팬 기록</summary>${a.seasons.map(s=>`<div class="so-season"><b>${s.year}/${(''+(+s.year+1)).slice(-2)}</b><br>
    ${s.player?`가장 많이 언급한 선수 · ${esc(s.player.name)} ${s.player.posts}건<br>`:''}
    ${s.authors.map(([h,n])=>esc(fanBy(h)?.name||h)+' '+n+'건').join(' · ')}${save?.terraces?.awards?.[s.year]&&model.community?'':Stands.award(save,s.year)||embed(s.sample)}</div>`).join('')}</details>`:''}`
 }
 function bio(f){
  const a=model.activity, pairs=a?.friends?.[f.handle], latest=a?.latest?.[f.handle]
  const record=f.handle==='teamdesk'?`<small>최근 선발 기록에 따른 앱의 예상입니다.</small>`+
   Object.entries(model.analytics?.records||{}).reverse().map(([y,[n,x,k,m]])=>`<div>${esc(y)} 시즌 · 공식전 ${n}경기 · 명단 ${x}/${11*n} · 위치 ${k?m+'/'+11*k:'미확인'}</div>`).join('')+
   Object.entries(model.analytics?.unverified||{}).reverse().map(([y,n])=>`<div>${esc(y)} 시즌 · 미확인 ${n}건</div>`).join(''):''
  return `<div class="so-memory">${record}${Community.disputes(f)}
   ${pairs?.length?`<div>자주 대화한 계정 ${pairs.map(([h,n])=>`<button data-so-author="${esc(h)}">@${esc(h)} · ${n}회</button>`).join(' ')}</div>`:''}
   ${latest?`<details><summary>최근 발언 · ${fmtDate(latest.date)}</summary>${esc(latest.text)}</details>`:''}
   ${model.version?`<button data-so-person="${esc(f.handle)}">이 계정 설정</button>`:''}</div>`
 }
 function discussion(posts,e,key,t){
  const children=posts.map(()=>[])
  posts.forEach((p,i)=>{
   if(Number.isInteger(p.parent)&&p.parent>=0&&p.parent<i)children[p.parent].push(i)
  })
  const descendants=i=>children[i].flatMap(j=>[j,...descendants(j)])
  function post(i,inline=false){
   const p=posts[i],f=historical(p.author,t)
   if(!f)return ''
   const r=p.recall, parent=posts[p.parent], target=parent?.author||(p.reply?(reporter(e)?.handle||handle(e)):'')
   const id=key+'-p'+i
   const chain=inline||author?[]:descendants(i)
   const preview=tab==='rival'||((e.key===(event||model.threads[0]?.event.key)||(e.story&&key.endsWith('-base')))&&i===posts.findIndex(q=>q.parent==null&&!q.reply))
   const expanded=preview!==replies.has(id)
   const context=target?`<small class="so-target">${author?esc(subject(e))+' · ':''}<span>@${esc(target)}</span>에게 보낸 답글</small>`:`<small>${esc(subject(e))}</small>`
   return `<article class="so-post">${avatar(f)}<div>
    <div class="so-top">${idButton(f)}${stamp(e)}</div>
    ${p.reply&&!author&&tab!=='fans'?'':context}
    ${(author||tab==='rival')&&parent?`<blockquote>${esc(parent.text)}</blockquote>`:''}
    <p>${esc(p.text)}</p>${embed(p.quote)}
    ${r?`<details class="so-recall"><summary>이전에 남긴 글 · ${fmtDate(r.date)} · ${esc(r.subject)}</summary>${esc(r.text)}</details>`:''}
    ${chain.length||(!target&&(!inline||featured===t))?`<div class="so-tools">
     ${chain.length?`<button data-so-replies="${esc(id)}" aria-expanded="${expanded}">${comment} 대화 ${chain.length}</button>`:''}
     ${like(id)}</div>`:''}
   </div></article>${chain.length&&expanded?`<div class="so-replies so-dialogue">${chain.map(j=>post(j,true)).join('')}</div>`:''}`
  }
  return post
 }
 function batches(t){return [t.local,...(t.earlier||[]),t.extra,t.follow].filter(Boolean)}
 function storyFor(e){
  const id=e.game&&e.key.split('-m-')[1]?.split('-')[0]
  const c=save?.terraces?.stories?.[id]
  return c?.event===e.key?c:null
 }
 function fanStory(e){
  if(!['all','fans','club'].includes(tab))return ''
  const c=storyFor(e)
  if(!c||author&&!c.lines.some(l=>l.handle===author&&l.date===e.date))return ''
  return `<aside class="so-moment"><b>${esc(c.title)}</b>${c.lines[0]?.text===c.text?'':`<p>${esc(c.text)}</p>`}
   ${c.lines.map((l,i)=>`<div class="so-quote ${!i&&c.lines.length>1?'so-original':''}">
    ${l.photo?`<img alt="당시 페이스팩" src="data:image/png;base64,${esc(l.photo)}">`:''}
    <button class="so-user" data-so-author="${esc(l.handle)}"><b>${esc(l.name)}</b><small>@${esc(l.handle)} · ${fmtDate(l.date)}</small></button>
    <p>${esc(l.text)}</p></div>`).join('')}</aside>`
 }
 function visit(key,line=null){
  pending={key,line,revision:save.imported_unix_ms}
  if(page!=='social')return navigate('social')
  resolveVisit()
 }
 function resolveVisit(){
  if(!pending||!model||active)return
  const {key,line,revision:requested}=pending
  pending=null
  if(requested!==revision)return
  if(model.threads.some(t=>t.event.key===key)||archived?.event.key===key){
   select(key)
  }else if(model.version){
   const id=++serial
   active={id,original:key}
   window.chrome.webview.postMessage({social:'original',id,revision,branch:model.version,event:key,line})
  }
 }
 function select(key){
  author='';tab='all';event=key;away=false;expanded=false
  if(page==='social')reset()
 }
 function feature(t){
  if(!t)return ''
  const {event:e,local:b}=t,c=t.edition.community,topic=c.topics[0]
  const home=!(away&&c.visitors.length)
  const seat=(side,name)=>`<button data-cm-seat="${side}" aria-pressed="${home===(side==='home')}">${esc(name)} 팬석</button>`
  const lead=`<div class="cm-top"><div class="cm-score">${badge('clubs',e.logo,0)}${esc(e.club)} <strong>${e.game.scored} – ${e.game.conceded}</strong> ${esc(e.game.opponent)}${badge('clubs',e.game.opponent_logo,1)}</div><small>${fmtDate(e.date)} · ${e.game.home?'홈':'원정'}</small></div>`
  const nav=c.visitors.length?`<div class="cm-seats" role="group" aria-label="경기별 팬석">${seat('home','우리')}${seat('away',e.game.opponent)}</div>`:''
  const frame=body=>`<section class="cm-feature" aria-label="이번 경기 팬 반응">${lead}${nav}${body}</section>`
  if(!home)return frame(c.visitors.map((v,i)=>`<article class="so-post cm-guest"><span class="so-ava so-avatar-${i+1}">${esc(v.name[0])}</span><div><b>${esc(v.name)}</b>
   <small> @${esc(v.handle)}</small>${v.parent!=null?`<small class="so-target">@${esc(c.visitors[v.parent].handle)}에게 보낸 답글</small>`:''}<p>${esc(v.text)}</p></div></article>`).join(''))
  const post=discussion(b.posts,e,e.key+'-base',t)
  const ids=c.opinions.map(v=>v.index),main=c.opinions.find(v=>v.index===c.primary)
  const quote=c.minority!=null?c.minority:b.posts.findIndex(p=>p.quote?.event.includes('-v-'))
  const prior=quote>=0?`<div class="cm-label">${c.minority!=null?'소수 적중 · 다시 뜬 예측':'선발 예측 결과'}</div>${post(quote)}`:''
  const fact=topic?`<div class="cm-facts"><h2>${esc(topic.title)}</h2><div>${esc(topic.fact)}</div>${topic.before&&!c.meme?`<small>${esc(topic.before)}</small>`:''}</div>`:''
  const other=c.topics[1]
  const next=other?`<details class="cm-second"><summary>또 다른 쟁점 · ${esc(other.title)}</summary>${esc(other.fact)}</details>`:''
  const preview=[main?.index,c.opinions.find(v=>b.posts[v.index].parent===main?.index&&main?.stance*v.stance<0)?.index??
   c.opinions.find(v=>v.stance!==main?.stance)?.index].filter(Number.isInteger)
  const list=[...new Set([...preview,...(expanded?ids:[])])]
  const label=main&&c.popular?`이번 경기 인기글 · 추천 ${main.up} · 투표 ${main.turnout}명`:'팬 의견'
  const more=ids.length>preview.length?`<button class="cm-more" data-cm-all aria-expanded="${expanded}">${expanded?'대화 접기':`대화 전체 보기 · ${ids.length}개`}</button>`:''
  return frame(fanStory(e)+fact+prior+(main?`<div class="cm-label">${label}</div>`:'')+
    list.map(i=>post(i,true)).join('')+more+Community.canvas(t)+next)
 }
 function group(t,b){
  const e=t.event, extra=b!==t.local, by=historical(reporter(e)?.handle,t)
  const key=e.key+(b===t.follow?'-follow':b===t.extra?'-ai':extra?'-old'+t.earlier.indexOf(b):'-base'), expanded=replies.has(key)
  const post=discussion(b.posts,e,key,t)
  const comments=b.posts.flatMap((p,i)=>p.reply?[i]:[])
  const job=model.jobs?.[e.key]
  const pending=!t.extra&&model.ready&&job===null
  const showHead=author?by?.handle===author:by?!['club','fans','rival','legend'].includes(tab):!['fans','press','rival','legend'].includes(tab)
  let result=''
  if(showHead&&b!==t.follow&&(!extra||b.caption||comments.length)){
   const badge=by?idButton(by):`<button class="so-user" data-so-tab="club"><b>${esc(e.club)}</b>${check}<small>@${esc(handle(e))}</small></button>`
   result=`<article class="so-post" data-so-key="${esc(key)}">${by?avatar(by):clubAvatar(e)}<div>
    <div class="so-top"><div class="so-id">${badge}${extra?'<small class="so-tag">AI 후속 글</small>':''}</div>${stamp(e)}</div>
    ${extra?`<small>${esc(subject(e))}</small>`:''}<p>${esc(b.caption)}</p>${extra?'':artwork(e)+ballot(t)}
    <div class="so-tools">
     ${comments.length?`<button data-so-replies="${esc(key)}" aria-expanded="${expanded}">${comment} 답글 ${comments.length}</button>`:''}${like(key)}
     ${extra&&b.usage?`<small>입력 ${b.usage[0]} · 출력 ${b.usage[1]} 토큰</small>`:''}
     ${pending?'<small role="status" class="so-tag">AI 반응 작성 중…</small>':''}
    </div>${!extra&&job?`<small class="so-error">${esc(job)}</small>`:''}</div></article>`
   if(expanded)result+=`<div class="so-replies">${comments.map(i=>post(i)).join('')}</div>`
  }
  if(!extra&&featured!==t){
   result+=fanStory(e)
   if(t.edition?.community&&!author&&tab==='all')result+=`<button class="cm-more" data-so-origin="${esc(e.key)}">경기 팬석 보기 →</button>`
  }
  if(tab==='club')return result
  const visible=b.posts.flatMap((p,i)=>{
   const c=t.edition?.community
   if(!extra&&featured===t&&(c.opinions.some(v=>v.index===i)||c.minority===i||p.quote?.event.includes('-v-')))return []
   const type=fanBy(p.author)?.role
   const show=author?p.author===author:['rival','press','legend'].includes(tab)?type===tab:
    p.parent==null&&(tab==='fans'?type!=='press'&&type!=='legend':!p.reply)
   return show?[i]:[]
  })
  const fold=tab==='all'&&!event&&!author&&(extra||t.edition)&&visible.length>2
  if(fold&&!extra){
   const priority=i=>b.posts[i].quote?0:fanBy(b.posts[i].author)?.role==='legend'?1:2
   visible.sort((i,j)=>priority(i)-priority(j))
  }
  const expandKey=key+'-more',full=replies.has(expandKey)
  result+=visible.slice(0,fold&&!full?2:undefined).map(i=>post(i)).join('')
  if(fold)result+=`<button class="so-more" data-so-replies="${esc(expandKey)}" aria-expanded="${full}">${full?'팬 글 접기':'팬 글 '+(visible.length-2)+'개 더 보기'}</button>`
  return result
 }
 function archive(){
  const a=save?.terraces?.archive
  if(!a)return ''
  const state=a.pending?'공약 진행 중':a.files>1?'기억 이어짐':a.separate?'별도 진행':'기록 중'
  return `<div class="so-archive">
   <div class="so-top"><b>경력 보관함</b><strong>${state}</strong></div>
   <div>파일 ${a.files}개 · 저장 ${a.saves}회 · 공식전 ${a.games}경기</div>
   ${a.extra?`<div>이전 저장본에서 ${a.extra}경기 추가</div>`:''}
   ${a.recent?.length?`<details><summary>${fmtDate(a.since)}부터 기록</summary>
    ${a.recent.map(([source,date])=>`<div><time>${fmtDate(date)}</time> ${esc(source)}</div>`).join('')}
    ${a.files>a.recent.length?'최근 파일 5개만 표시':''}</details>`:''}
  </div>`
 }
 function profile(e){
  const usage=model.threads.flatMap(batches).flatMap(b=>b.usage?[b.usage]:[])
  const tokens=i=>usage.reduce((n,v)=>n+v[i],0).toLocaleString('ko-KR')
  const budget=model.budget
  const people=model.fans.filter(f=>!['press','legend'].includes(f.role)).length
  return `<div class="so-profile"><div class="so-id">${clubAvatar(e)}<div><h2>${esc(e.club)} ${check}</h2><small>@${esc(handle(e))} · 가상 구단</small></div></div>
   <div class="so-summary"><strong>${budget?.blocked?'AI 예산 보호 중':model.ready?'AI 반응 자동 생성':'로컬 모드'} · 팬 ${people}명</strong>
    ${budget?`<div class="so-budget"><div class="so-top"><span>시즌 예산</span><b>${Math.ceil(budget.used).toLocaleString('ko-KR')} / ${budget.limit.toLocaleString('ko-KR')}원</b></div><progress aria-label="시즌 예산 사용량" value="${budget.used}" max="${budget.limit}"></progress></div>`:''}
    <p>${budget?.blocked?'남은 예산으로 다음 요청의 최대 비용을 감당할 수 없어 로컬 반응만 추가합니다.':model.ready?'새 소식과 관련 팬 글을 OpenAI에 보냅니다. '+(model.settings?.second?'주요 경기 최대 2회, 그 외 1회.':'소식당 유료 요청 1회.'):'.env에 OPENAI_API_KEY를 설정하면 다음 새 소식부터 자동 생성합니다.'}</p>
    ${budget||usage.length?`<details class="so-usage"><summary>이번 시즌 AI 사용량 · ${usage.length}건</summary>${esc(model.model)}<br>입력 ${tokens(0)} · 출력 ${tokens(1)} 토큰${budget?`<br>7월~다음 해 6월 · 모든 저장본 합산<br>달러당 ${budget.rate.toLocaleString('ko-KR')}원으로 여유 있게 계산한 예상 금액입니다. 실제 청구액과 다를 수 있습니다.${budget.held?`<br>비용 미확정 ${budget.held}건의 예약액 포함`:''}`:''}</details>`:''}
   ${archive()}${pulse()}</div></div>`
 }
 function matchesTab(t){
  const e=t.event,kind=e.story?.kind
  if(author)return reporter(e)?.handle===author||storyFor(e)?.lines.some(l=>l.handle===author&&l.date===e.date)||batches(t).some(b=>b.posts.some(p=>p.author===author))
  if(tab==='moves')return !!e.transfer||kind==='rumour'
  if(tab==='manager'||tab==='lineup'||tab==='rumour')return kind===tab
  if(tab==='club')return !kind
  if(tab==='press'&&kind)return true
  if(['rival','press','legend'].includes(tab))return batches(t).some(b=>b.posts.some(p=>fanBy(p.author)?.role===tab))
  return true
 }
 function paint(){
  const root=$('page'),offset=root.scrollTop
  const focus=document.activeElement
  const keep=root.contains(focus)
  const opened=new Set([...root.querySelectorAll('details[open]')].map(d=>d.querySelector('summary')?.textContent))
  const timeline=archived&&archived.event.key===event?[archived,...model.threads]:model?.threads||[], first=timeline[0]?.event
  const list=timeline.filter(t=>!event||event===t.event.key).filter(matchesTab)
  const f=fanBy(author)
  const status=error||notice||(active&&!model?'저장된 소식을 불러오고 있습니다.':!first?'이번 시즌에 확인된 소식이 없습니다.':'')
  const latest=tab==='all'&&!author?list.find(t=>t.event.game):null
  const card=latest?.edition?.community
  featured=card&&(card.opinions.length||card.minority!=null||card.visitors.length||card.meme)?latest:null
  const body=list.slice(0,limit).map(t=>batches(t).map(b=>group(t,b)).join('')).join('')
  const counts=new Map()
  const countPost=h=>counts.set(h,(counts.get(h)||0)+1)
  for(const {event:e} of timeline)for(const l of storyFor(e)?.lines||[])if(l.date===e.date)countPost(l.handle)
  for(const t of timeline)for(const b of batches(t)){
   if(t.event.story)countPost(reporter(t.event)?.handle)
   for(const p of b.posts)countPost(p.author)
  }
  const directory=first?`<select class="so-directory" aria-label="계정 찾기"><option value="">계정 찾기 · ${model.fans.length}개</option>
    ${['press','legend','rival','fan'].map(key=>`<optgroup label="${role({role:key})}">${model.fans.filter(f=>(f.role||'fan')===key).map(f=>`<option value="${esc(f.handle)}" ${author===f.handle?'selected':''}>${esc(f.name)} @${esc(f.handle)}</option>`).join('')}</optgroup>`).join('')}</select>`:''
  const rail=first?`<aside class="so-rail">${profile(first)}${directory}<h3>참여 계정</h3>${model.fans.slice().sort((a,b)=>(counts.get(b.handle)||0)-(counts.get(a.handle)||0)).map(f=>{
    const count=counts.get(f.handle)
    return count?`<button data-so-author="${esc(f.handle)}" aria-pressed="${author===f.handle}">${avatar(f)}<span><b>${esc(f.name)}</b><small>@${esc(f.handle)}</small></span><span class="so-count">${count}건</span></button>`:''
   }).join('')}</aside>`:''
  root.innerHTML=`<div class="so-wrap"><section class="so-stream">
    <div class="so-head"><div class="so-actions"><h1>구단 SNS</h1><button class="so-reload" data-so-refresh aria-label="새로 고침" ${active?'disabled':''}>${reload}</button>${model?.version?`<button class="so-reload" aria-label="SNS 설정" title="SNS 설정" data-so-settings>${svg('<path d="M10 2h4l.7 2.5 2.1.9L19 4l2 3-1.5 2 .8 2 2 .6v3l-2.4.6-.8 1.8 1 2-2.7 2-2-1.3-2 .6-.6 2H10l-.6-2.3-2-.7-2 1.1-2.2-2.4 1.1-2-.8-2.1L1.6 14v-3l2.3-.7.7-2-1-2L6 4l2 1 1.6-.6Z"/><circle cx="12" cy="12" r="3.4"/>')}</button>`:''}</div>
    ${first&&!f?`<select aria-label="소식 선택" id="so-event"><option value="">이번 시즌 전체 · ${timeline.length}건</option>
     ${timeline.map(({event:e})=>`<option value="${esc(e.key)}" ${event===e.key?'selected':''}>${fmtDate(e.date)} · ${esc(subject(e))}</option>`).join('')}</select>`:''}</div>
    ${first?`<div class="so-mobile">${featured?`<details><summary>${model.budget?.blocked?'예산 보호 중':model.ready?'AI 반응 자동 생성':'로컬 모드'} · ${model.budget?Math.ceil(model.budget.used).toLocaleString('ko-KR')+' / '+model.budget.limit.toLocaleString('ko-KR')+'원 · ':''}계정과 사용량</summary>${profile(first)}${directory}</details>`:profile(first)+directory}</div>`:''}
    ${Community.back()}
    ${f?`<div class="so-bio"><button class="so-back" data-so-back>← 타임라인</button><div class="so-id">${avatar(f)}<div><h2>${esc(f.name)}</h2><small>@${esc(f.handle)} · ${role(f)}</small></div></div><p>${esc(f.voice)}</p>${bio(f)}</div>`:
      `<div class="so-tabs" role="group" aria-label="소식 분류">${[['all','전체'],['club','구단'],['fans','팬'],['press','기자'],...(model?.fans.some(f=>f.role==='legend')?[['legend','레전드']]:[]),['rival','라이벌'],['moves','이적']].map(([key,label])=>`<button data-so-tab="${key}" aria-pressed="${tab===key}">${label}</button>`).join('')}</div>
      <div class="so-topics">${Object.entries(storyLabel).map(([key,name])=>`<button data-so-tab="${key}" aria-pressed="${tab===key}">${name} <b>${timeline.filter(t=>t.event.story?.kind===key).length}</b></button>`).join('')}</div>`}
    <div role="status" class="so-status ${error?'error':''}">${esc(status)}</div>
    ${event?`<button class="so-back cm-return" data-so-back>← 이번 시즌 전체 소식</button>`:''}
    ${feature(featured)}
    ${first&&!event&&!author&&tab==='all'?Community.awards(embed):''}
    ${body||(!status?'<div class="empty">해당하는 게시물이 없습니다.<br><button data-so-back class="so-back">전체 소식 보기</button></div>':'')}
    ${list.length>limit?'<button class="so-more" data-so-more>이전 소식 더 보기</button>':''}</section>${rail}</div>`
  loadBadges(root)
  Community.draw()
  root.querySelectorAll('details').forEach(d=>{if(opened.has(d.querySelector('summary')?.textContent))d.open=true})
  root.scrollTop=offset
  if(keep){
   const find=selector=>root.querySelector(selector)
   const attr=['data-so-like','data-so-replies','data-so-refresh','data-so-more','data-so-settings','data-so-person','data-so-author','data-so-origin','data-cm-seat','data-cm-all'].find(k=>focus.hasAttribute(k))
   const control=focus.id?$(focus.id):attr?find(`[${attr}="${CSS.escape(focus.getAttribute(attr))}"]`):null
   const selected=find('.so-bio [data-so-back],.so-tabs [aria-pressed=true],.so-topics [aria-pressed=true]')
   const next=control||selected||find('.so-reload')
   next?.focus({preventScroll:true})
  }
 }
 function reset(){
  limit=5
  $('page').scrollTop=0
  paint()
  $('page').scrollIntoView({block:'start'})
  focusControl($('page').querySelector('.so-bio [data-so-back],.so-tabs [aria-pressed=true],.so-topics [aria-pressed=true]'))
 }
 document.addEventListener('change',e=>{
  if(page!=='social')return
  if(e.target.matches('.so-directory')){
   author=e.target.value;tab='all';event='';return reset()
  }
  if(e.target.id!=='so-event')return
  away=false;expanded=false
  event=e.target.value
  tab='all';author=''
  reset()
 })
 document.addEventListener('click',e=>{
  const b=e.target.closest('#page.social button')
  if(!b)return
  const d=b.dataset
  notice=''
  if(d.soSettings!=null||d.soPerson)return SocialSettings.open(model,savePreferences,d.soPerson)
  if(d.soRefresh!=null)return request()
  if(d.cmSeat){away=d.cmSeat==='away';return paint()}
  if(d.cmAll!=null){expanded=!expanded;return paint()}
  if(d.soOrigin)return visit(d.soOrigin,Number(d.line)||null)
  if(d.soTab||d.soAuthor||d.soBack!=null){
   away=false;expanded=false
   author=d.soAuthor||''
   tab=d.soTab||'all'
   if(author||d.soBack!=null||!['fans','club','all'].includes(tab))event=''
   return reset()
  }
  if(d.soMore!=null)limit+=5
  else if(d.soLike){
   const on=!liked.has(d.soLike)
   if(on)liked.add(d.soLike);else liked.delete(d.soLike)
   b.setAttribute('aria-pressed',String(on))
   b.querySelector('span').textContent=on?'좋아요 취소':'좋아요'
   return
  }else if(d.soReplies){
   if(replies.has(d.soReplies))replies.delete(d.soReplies);else replies.add(d.soReplies)
  }else return
  paint()
 })
 return {open,receive,visit}
})()
