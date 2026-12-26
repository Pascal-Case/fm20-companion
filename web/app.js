'use strict'
const $ = id => document.getElementById(id)
const esc = value => String(value??'—').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const ts = t => t ? new Date(t).toLocaleString('sv-SE').slice(0,19) : '—'
const ratio = (a,b) => a==null || !b ? null : Number((100*a/b).toFixed(1))
const pct = x => x==null ? '—' : x+'%'
// The printed measurement is also the accessible label. Unknown values have no track.
function level(value,max,tone,label=num(value)){
 if(!Number.isFinite(value)||value<0||value>max)return esc(label)
 return `<span class="level ${tone}" style="--filled:${100*value/max}%">${esc(label)}</span>`
}
const num = x => x??'—'
const signed = x => x==null?'—':x>0?'+'+x:String(x)
const delta = x => `<strong class="${x>0?'gain':x<0?'loss':'neutral'}">${signed(x)}</strong>`
const sum = (arr,f) => arr.reduce((s,x)=>s+f(x),0)
const fmtDate = d => esc(d).replaceAll('-','.')

const versus = f => f.us ? '원정' : '홈'
const verdict = f => A.scoreline(f).verdict
const score = f => {
  const {home,away}=A.scoreline(f)
  const side=(n,i)=>i===f.us?`<b>${n}</b>`:`<span>${n}</span>`
  return `<span class="result" role="img" aria-label="홈 ${home} 대 원정 ${away}, 내 팀 ${versus(f)}">${side(home,0)} – ${side(away,1)}</span>`
 }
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
let logos={}
let squad=null, save=null, games=[], roster=[], statusData=null, trends={}, offline=false
let observedHistory=[], observationModel=''
let page='match', detail='numbers', focusPlayer='', query='', group='', order='ca', ascending=false
let view=A.scope([],filters), notice='', previousMatch=null, showGoals=false
let matchQuery=''
let rosterContext=null, selectedRow=null, composing=false, deferred=null
let seasonOrigin=null
let sourceOrigin='match'
const trail=[]
const compactWindow=matchMedia('(max-height:760px), (max-width:1000px)')
const narrow=matchMedia('(max-width:680px)')
function density(enabled){
 document.documentElement.classList.toggle('compact',enabled)
 $('compact').setAttribute('aria-pressed',String(enabled))
}
density(compactWindow.matches)
compactWindow.addEventListener('change',e=>density(e.matches))
const write=(node,value)=>{
 const text=String(value??'—')
 if(node.textContent!==text)node.textContent=text
}
function focusControl(node){
 if(!node)return
 node.focus({preventScroll:true})
 const rect=node.getBoundingClientRect()
 const parent=node.closest('#detail,#player,#table,#gameList')
 const bounds=parent?.getBoundingClientRect()
 const sticky=parent?.id==='table'?parent.querySelector('thead th'):
  !narrow.matches&&node.closest('#sheet,#rematch')?parent?.querySelector('.tabs'):null
 const top=sticky&&!node.closest('thead')?sticky.getBoundingClientRect().bottom:bounds?.top
 if(rect.top<(top??0) || rect.bottom>(bounds?.bottom??innerHeight) || rect.top<0 || rect.bottom>innerHeight ||
    rect.left<(bounds?.left??0)||rect.right>(bounds?.right??innerWidth)){
  node.scrollIntoView({block:'nearest',inline:'nearest'})
 }
}
function currentControl(){
 const e=document.activeElement
 if(!$('page').contains(e))return null
 if(e.closest('.replay-controls'))return '#playGoals'
 if(e.id)return '#'+e.id
 if(e.matches('summary'))return `[data-metric="${e.parentElement.dataset.metric}"] summary`
 const item=e.closest('[data-metric]')
 const prefix=item?`[data-metric="${item.dataset.metric}"] `:e.matches('.game')?'#gameList ':''
 for(const k of ['detail','match','select','profile','sort','player','jump']){
  if(e.dataset[k])return `${prefix}button[data-${k}="${CSS.escape(e.dataset[k])}"]`
 }
 return null
}
const position=a=>!a?'명단 미확인':a.started?'선발':a.played?'교체':'미출전'
const selectorLabel=()=>`${filters.league||'모든 대회'} · ${filters.venue===''?'홈·원정':filters.venue==='0'?'홈':'원정'}`
const arrow='<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="m6 3 5 5-5 5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>'

function setScope(pinned, receiving=false) {
 const next=A.scope(games,filters,pinned)
 if(pinned && !next.pinned){
  notice='새 저장본에서 선택한 경기를 찾지 못했습니다.'
 }else if(!receiving)notice=''
 view=next
 roster=A.players(squad,save,view)
 if(!roster.some(p=>p.key===focusPlayer) && !(group==='faces' && save?.players?.some(p=>A.playerKey(p.uid)===focusPlayer))){
  focusPlayer=roster.find(p=>p.uid!=null)?.key||roster[0]?.key
 }
}

function rememberMatch(){
 const list=$('gameList'),panel=$('detail')
 if(!list)return
 previousMatch={
  key:view.fixture && A.key(view.fixture), first:view.list[0] && A.key(view.list[0]),
  pinned:view.pinned,filters:{...filters},matchQuery,detail,control:currentControl(),
  shapeSide:panel.querySelector('.tactics-body')?.dataset.shapeSide,
  stage:panel.querySelector('.tactics-body')?.dataset.stage,
  top:list.scrollTop,left:list.scrollLeft,detailTop:panel.scrollTop,windowTop:window.scrollY,
  statsLeft:panel.querySelector('.scroll')?.scrollLeft||0,
  expanded:[...panel.querySelectorAll('details[open]')].map(d=>d.dataset.metric)
 }
}

function receive(v){
 if('kit_studio' in v)return KitStudio.receive(v.kit_studio)
 if('world' in v)return World.assets(v.world)
 if('community' in v)return Community.receive(v.community)
 if('social' in v)return Social.receive(v.social)
 if('face_revision' in v)return Faces.receive(v)
 if(v.roster_busy){rosterAction='busy';updateRosterNotice();return}
 if('season' in v)return Season.receive(v.season)
 if('training' in v)return Training.receive(v.training)
 if('youth' in v)return Youth.receive(v.youth)
 if('font_options' in v || 'font_saved' in v)return FontPicker.receive(v)
 if(Rematch.defer(v))return
 // Keep a manual drill-down on its own file. Restore the latest live table on exit.
 if(seasonOrigin?.live){
  if('squad' in v){seasonOrigin.live=v;return}
  if(v.trends){seasonOrigin.live.trends=v.trends;return}
 }
 if(v.static){
  offline=true
  for(const name of ['training','social','world']){
   document.querySelector(`#mainnav [data-page=${name}]`).hidden=true
   if(page===name)page='match'
  }
 }
 if('squad' in v){
  // Keep the original input and composition session alive across WebView messages.
  if(composing){deferred=v;return}
  const active=currentControl()
  const input=active==='#matchQuery'&&$('matchQuery')
  const caret=input&&[input.selectionStart,input.selectionEnd,input.selectionDirection]
  rememberMatch()
  logos=v.logos||{}
  squad=v.squad; save=v.save; games=save?.history?.matches||[]; trends=v.trends||{}
  if(save&&v.terraces)save.terraces=v.terraces
  Training.observe(null)
  const title=`FM20 Companion · ${save?.history?games.length+'경기':'경기 분석 대기'} · ${squad?.players?.length??0}명`
  if(document.title!==title)document.title=title
  if(filters.league && !games.some(f=>f.competition===filters.league))filters.league=''
  const selected=rosterContext?.matchKey||view.pinned
  setScope(selected,true)
  if(rosterContext && !view.pinned)restoreRoster()
  if(page==='players'){
   const offset=[$('table').scrollTop,$('table').scrollLeft,$('player').scrollTop]
   updateHint()
   playerTable()
   if(active?.includes('data-jump') && $('olderGames'))$('olderGames').open=true
   $('table').scrollTop=offset[0];$('table').scrollLeft=offset[1];$('player').scrollTop=offset[2]
  }else if(page==='match')render()
  else if(page==='season')Season.update()
  else if(page==='training')Training.update()
  else if(page==='social')Social.open()
  else if(page==='world')World.update()
  if(page!=='season' && active && active!=='#query')focusControl(document.querySelector(active)||$('profileName')||$('query')||$('latest')||$('checkSource'))
  if(caret)$('matchQuery')?.setSelectionRange(...caret)
 }else if(v.observed_history){
  observedHistory=v.observed_history
 }else if(v.trends){
  if(deferred)deferred.trends=v.trends
  trends=v.trends
  if(page==='players')updateTrend()
 }else{
  statusData=v
  if(!seasonOrigin?.live)Training.observe(v)
  // A new installation can receive readings indefinitely before the first squad.
  if(!$('page').className)render()
 }
 status()
}

function status(){
 const r=statusData,s=r?.sources,c=A.connection(r,offline)
 $('connection').classList.toggle('online',c.online)
 write($('status'),c.label)
 const source=seasonOrigin?.live?'직접 선택 · '+save.source:page==='season'?Season.source():null
 write($('source'),source||`${s?.save_status||'저장 기준'}   ${ts(save?.file_modified_unix_ms)}   ·   ${save?.players?.length??0}명 연결   ·   ${save?.history?games.length+'경기':'경기 분석 대기'}`)
 if($('setupStatus'))write($('setupStatus'),s?.save_status||'')
 write($('timing'),offline?'오프라인 분석':`${c.board}   ·   화면 확인 ${ts(r?.last_success_unix_ms)}`)
 const warnings=[...(source?[]:[notice,r?.history_error,save?.history?.warning,s?.save_status?.includes('보류')?s.save_status:null]), c.stale?'화면 갱신이 지연되고 있습니다. 마지막 관측값을 표시합니다.':''].filter(Boolean)
 if(page==='players')updateRosterNotice()
 const hideWarning=warnings.length===0
 if($('warning').hidden!==hideWarning)$('warning').hidden=hideWarning
 write($('warning'),warnings.join('   ·   '))
 if(page==='live')updateLive(c)
 if(page==='source')updateSources(c)
 if(page==='training')Training.status()
}

function render(){
 if(page!=='world')World.close()
 GoalReplay.close(false)
 document.querySelectorAll('[data-page]').forEach(b=>b.setAttribute('aria-current',b.dataset.page===page?'page':'false'))
 $('page').className=page
 const current=document.querySelector('header [aria-current=page]')
 $('page').setAttribute('aria-label',page==='source'?'수집 상태와 자료 출처':current.textContent.trim())
 if(page==='match')matches()
 if(page==='season')Season.open()
 if(page==='players')players()
 if(page==='training')Training.open()
 if(page==='social')Social.open()
 if(page==='world')World.open()
 if(page==='live')live()
 if(page==='source')sources()
}

function updateSelection(){
 const list=$('gameList')
 const current=view.fixture&&A.key(view.fixture)
 const find=A.fold(matchQuery).replaceAll('-','.')
 let first,chosen,count=0
 for(const [i,button] of list.querySelectorAll('.game').entries()){
  const selected=button.dataset.match===current
  const f=view.list[i]
  const hidden=!!find&&!A.fold(opponent(f).name+' '+f.date).replaceAll('-','.').includes(find)
  if(button.hidden!==hidden)button.hidden=hidden
  button.tabIndex=-1
  button.setAttribute('aria-pressed',String(selected))
  if(!button.hidden){
   first??=button
   if(selected)chosen=button
   count++
  }
 }
 if(first)(chosen||first).tabIndex=0
 write($('matchCount'),count)
 $('noMatchFound').hidden=!find||!!count||!view.list.length
 const b=$('latest')
 b.setAttribute('aria-pressed',String(!view.pinned))
 write(b,view.pinned?'선택 경기 고정':'최신 경기 따라가기')
 b.title=view.pinned?'새 경기 수신 시 최신 경기로 이동':'현재 경기를 고정'
}

const competitionTypes=[
 [/^(?:잉글랜드 )?프리미어 ?리그$|^(?:English )?Premier League$/i,'프리미어 리그','EPL','premier'],
 [/^(?:유럽 |UEFA )?챔피언스 ?리그$|^(?:UEFA )?Champions League$/i,'챔피언스 리그','UCL','champions'],
 [/^(?:잉글랜드 )?FA ?컵$|^(?:English )?FA Cup$/i,'FA컵','FA컵','fa'],
 [/^(?:잉글랜드 )?리그 ?컵$|^(?:English League|EFL|Carabao) Cup$/i,'리그컵','리그컵','leaguecup'],
 [/^(?:잉글랜드 )?(?:채리티|커뮤니티) ?[실쉴]드$|^(?:FA )?(?:Charity|Community) Shield$/i,'커뮤니티 실드','실드','shield'],
 [/^(?:유럽 |UEFA )?[수슈]퍼 ?컵$|^UEFA Super Cup$/i,'UEFA 슈퍼컵','슈퍼컵','super'],
 [/^친선 ?경기$|^(?:Club )?Friendly$/i,'친선 경기','친선','friendly']
]

function competitionLabel(name){
 const item=competitionTypes.find(([pattern])=>pattern.test(name))
 if(!item)return {full:name,short:name,tone:'other'}
 return {full:item[1],short:item[2],tone:item[3]}
}

// Player photos stay in memory. A pack update replaces only the images, keeping
// scroll, open dialogs, keyboard focus and any unsaved training notes intact.
const Faces=(()=>{
 let revision=0,players={}
 const portraits=new Map(),pending=new Set()
 const same=(a,b)=>a.normalize('NFC').trim()===b.normalize('NFC').trim()
 function receive(v){
  if(v.faces){
   if(v.face_revision<=revision)return
   revision=v.face_revision
   players=v.faces
   portraits.clear()
   pending.clear()
   for(const el of document.querySelectorAll('fm-face'))el.paint()
   World.refreshFaces()
   if(page==='social')Community.draw()
   if(page==='players'){
    const option=$('group').querySelector('[value=faces]')
    if(option)option.hidden=!Faces.available()
    if(group==='faces'){
     if(!Faces.available())$('group').value=group=''
     playerTable()
    }
   }
  }else if(v.face_revision===revision && pending.delete(v.portrait)){
   if(v.data){
    portraits.set(v.portrait,v.data)
    if(portraits.size>6)portraits.delete(portraits.keys().next().value)
   }
   for(const el of document.querySelectorAll('fm-face[profile]')){
    if(Number(el.dataset.uid)===v.portrait && v.data)el.paint()
   }
  }
 }
 customElements.define('fm-face',class extends HTMLElement{
  connectedCallback(){this.paint()}
  paint(){
   this.replaceChildren()
   const uid=Number(this.dataset.uid),row=players[uid]
   if(!row||!same(row.name,this.dataset.name))return
   const profile=this.hasAttribute('profile')
   if(profile && !portraits.has(uid)){
    const current=revision
    requestAnimationFrame(()=>{
     if(!this.isConnected||revision!==current||pending.has(uid)||portraits.has(uid)||!window.chrome?.webview)return
     pending.add(uid)
     window.chrome.webview.postMessage({face_revision:revision,portrait:uid})
    })
    return
   }
   const data=profile?portraits.get(uid):row.cutout
   if(!data)return
   const img=new Image()
   img.alt=''
   img.decoding='async'
   img.onerror=()=>img.remove()
   img.src='data:image/png;base64,'+data
   this.append(img)
  }
 })
 const has=p=>!!players[p.uid] && same(players[p.uid].name,p.name)
 // Use the same explicit UID + name match for World as for the player list.
 const cutout=p=>!offline&&Number.isInteger(p.uid)&&p.uid>0&&has(p)?players[p.uid].cutout:null
 return {receive,has,cutout,available:()=>Object.keys(players).length>0}
})()
function face(p,profile=false){
 if(offline||!Number.isInteger(p?.uid)||p.uid<=0||!p.name)return ''
 return `<fm-face aria-hidden="true" data-uid="${p.uid}" data-name="${esc(p.name)}"${profile?' profile':''}></fm-face>`
}

function badge(group,id,side){
 const fallback=group==='clubs'?iconShirt(side):''
 if(!Number.isInteger(id)||!logos[group]?.[id])return fallback
 const cls=group==='clubs'?'kit club-badge':'competition-mark'
 return `<img class="${cls}" data-pack="${group}" data-uid="${id}" data-kit="${side??''}" alt="" decoding="async">`
}

// Assign each source as a property so the (shared) image bytes never go
// through the HTML templates. Only PNGs from the local report can be used.
function loadBadges(root){
 for(const img of root.querySelectorAll('img[data-pack]')){
  const {pack,uid,kit}=img.dataset
  img.onerror=()=>{img.outerHTML=pack==='clubs'?iconShirt(Number(kit)):''}
  img.src='data:image/png;base64,'+logos[pack][uid]
 }
}

function fixtureButton(f){
 const x=opponent(f)
 const {full,short,tone}=competitionLabel(f.competition)
 const title=`${x.name} · ${f.competition} · ${versus(f)} · ${f.date}`
 const spoken=`${title}, ${verdict(f)}, 홈 ${f.sides[0].score} 대 원정 ${f.sides[1].score}`
 return `<button class="game" data-match="${esc(A.key(f))}" title="${esc(title)}" aria-label="${esc(spoken)}">
 <span class="rival">${badge('clubs',x.club_uid,1-f.us)}</span>
 <span class="game-info">
 <span class="game-top"><span class="opp"><b>${esc(x.name)}</b></span>${score(f)}${outcome(f)}</span>
 <small class="game-meta"><span class="competition" data-tone="${tone}"><span>${esc(full)}</span><span>${esc(short)}</span></span>
 <span class="ground">${versus(f)}</span><time>${fmtDate(f.date)}</time></small>
 </span></button>`
}

const checkSource='<button id="checkSource">수집 상태와 파일 확인'+arrow+'</button>'
function setupGuide(){
 if(offline)return '<div class="setup"><h1>이 보고서에는 경기 기록이 없습니다.</h1><p>Windows 앱에서 저장본을 확인하세요.</p>'+checkSource+'</div>'
 const step=(done,name,info)=>`<li data-ready="${!!done}"><span>${done?'확인됨':'확인 필요'}</span><div><h2>${name}</h2><p>${info}</p></div></li>`
 const rosterInfo=squad?esc(squad.source||'전체 명단')+' · '+squad.players.length+'명':
  '이름, 포지션, 현재 기량, 잠재 기량을 포함해 전체 명단을 UTF-8 웹 페이지로 내보내세요. 파일은 <b>문서\\Sports Interactive\\Football Manager 2020</b>에 둡니다.'
 const saveInfo=save?esc(save.source||'저장본')+' · '+ts(save.file_modified_unix_ms):
  '같은 경력의 게임을 Football Manager 2020 폴더 아래 <b>games</b>에 저장하세요. 가장 최근에 수정한 .fm 파일을 확인합니다.'
 return `<section class="setup"><h1>${save&&squad?'아직 분석할 경기가 없습니다':'경기 분석을 시작하려면'}</h1>
 <p>${save&&squad?'경기를 마치고 게임을 저장하면 확인된 기록이 이곳에 표시됩니다.':'선수단 명단과 저장본이 연결되면 경기 기록을 자동으로 읽습니다.'}</p>
 <ol>${step(squad,'선수단 HTML',rosterInfo)}${step(save,'게임 저장본',saveInfo)}</ol>
 <p id="setupStatus" role="status"></p>${checkSource}</section>`
}
function matches(){
 if(!games.length){
  $('page').innerHTML=setupGuide()
  return
 }
 const list=view.list
 const competitions=[...new Set(games.map(f=>f.competition))]
 const options=(items,value)=>items.map(([id,label])=>`<option value="${esc(id)}" ${id===value?'selected':''}>${esc(label)}</option>`).join('')
 $('page').innerHTML=`<aside class="games"><div class="tools">
 ${seasonOrigin?'<button id="backSeason">← 시즌 결산으로 돌아가기</button>':''}
 ${trail.length?`<button id="backCompare">${arrow}비교하던 경기로 돌아가기</button>`:''}
 <div class="list-title"><h1>경기 기록 <span id="matchCount" role="status">${list.length}</span></h1>
 <button id="latest" ${list.length?'':'disabled'}></button></div>
 ${view.fixture?'<button class="skip" id="toStats">경기 상세로 건너뛰기</button>':''}
 <label class="search match-search">${searchIcon}<input id="matchQuery" type="search" autocomplete="off" value="${esc(matchQuery)}" aria-label="상대 팀 또는 날짜로 경기 찾기" aria-describedby="searchHint" placeholder="상대 팀 또는 날짜 찾기"></label>
 <select id="league" aria-label="대회 선택">${options([['','모든 대회'],...competitions.map(c=>[c,c])],filters.league)}</select>
 <div class="scope-tools">
 <select id="venue" aria-label="우리 팀 경기 장소">${options([['','홈·원정'],['0','홈'],['1','원정']],filters.venue)}</select>
 <select id="limit" aria-label="분석 경기 수">${options([[5,'5경기'],[10,'10경기']],filters.limit)}</select></div>
 <div class="guide"><span>상대 팀 · 대회</span><span>홈 – 원정 · 결과</span></div>
 <small id="searchHint">검색은 목록에만 적용됩니다.</small></div>
 <div class="game-list" id="gameList" tabindex="-1" role="group" aria-label="경기 선택, 방향키로 이동">${list.map(fixtureButton).join('')||empty('조건에 맞는 경기가 없습니다.')}
 <div id="noMatchFound" class="empty" hidden>일치하는 경기가 없습니다.<br><button id="clearMatch">검색 지우기</button></div></div></aside>
 <section id="detail" tabindex="-1"></section>`
 loadBadges($('gameList'))
 updateSelection()
 matchDetail()
 const old=previousMatch
 if(old && view.fixture && old.key===A.key(view.fixture)){
  if(detail==='tactics' && old.detail===detail && old.shapeSide!=null)tactics(view.fixture,Number(old.shapeSide),Number(old.stage))
  for(const row of document.querySelectorAll('details[data-metric]'))row.open=old.expanded.includes(row.dataset.metric)
  $('detail').scrollTop=old.detailTop
  const stats=$('detail').querySelector('.scroll')
  if(stats)stats.scrollLeft=old.statsLeft
  if(narrow.matches)window.scrollTo(0,old.windowTop)
  if(old.first===A.key(list[0])){
   $('gameList').scrollTop=old.top
   $('gameList').scrollLeft=old.left
   return
  }
 }
 revealSelection()
}
function revealSelection(){
 const button=$('gameList').querySelector('.game[tabindex="0"]')
 if(!button)return
 const box=$('gameList'), rect=button.getBoundingClientRect(), parent=box.getBoundingClientRect()
 if(rect.top<parent.top)box.scrollTop+=rect.top-parent.top
 else if(rect.bottom>parent.bottom)box.scrollTop+=rect.bottom-parent.bottom
 if(rect.left<parent.left)box.scrollLeft+=rect.left-parent.left
 else if(rect.right>parent.right)box.scrollLeft+=rect.right-parent.right
}
function matchDetail(){
 GoalReplay.close(false)
 const f=view.fixture
 $('detail').dataset.us=f?.us??''
 if(!f){
  $('detail').innerHTML='<div class="empty">선택한 대회와 장소에 해당하는 경기가 없습니다.<br><button id="resetScope">전체 경기 보기</button></div>'
  return
 }
 const crest=(x,i)=>`<div class="club">${badge('clubs',x.club_uid,i)}<div><h2>${esc(x.name)}</h2><small>${i?'원정':'홈'}${f.us===i?' <b>내 팀</b>':''}</small></div></div>`
 const frames=A.goalFrames(f)
 const goals=Array.isArray(f.goals)?f.goals:[]
 const strikes=[0,1].map(side=>{
  const go=new Map()
  for(const g of goals.filter(g=>g?.side===side)){
    const who=g.scorer||'선수 미확인'
    if(!go.has(who))go.set(who,[])
    go.get(who).push(`${g.minute}${g.added?'+'+g.added:''}′`)
  }
  return `<div>${[...go].map(([p,t])=>`<span>${ball}${esc(p)} <b>${t.join(', ')}</b></span>`).join('')}</div>`
 })
 $('detail').innerHTML=`<div class="board">
 <div class="board-head"><button id="openMatchday" aria-haspopup="dialog" aria-controls="matchday" title="신문 1면 · 선수 카드 · 시즌 노선도 · 10초 뉴스">
 <svg aria-hidden="true" viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M4 17a2 2 0 0 1-2-2V6h3m-1 11h12a2 2 0 0 0 2-2V3H6v12a2 2 0 0 1-2 2Z"/><path d="M8.5 7h7m-7 3h7m-7 3h4"/></svg>매치데이</button><div class="fixture" data-tone="${competitionLabel(f.competition).tone}">${badge('competitions',f.competition_uid)}${esc(f.competition)}<span>${fmtDate(f.date)}</span></div>
 ${frames.length?GoalReplay.trigger:''}</div>
 <div class="scores">${crest(f.sides[0],0)}<div class="final"><div>${score(f)}</div><small>경기 종료</small></div>${crest(f.sides[1],1)}</div>
 <div class="board-foot">${goals.length?`<div id="scorers" class="scorers${showGoals?' expanded':''}">${strikes.join('')}</div>`:''}</div></div>`
 if(frames.length)$('playGoals').onclick=()=>{
  Rematch.close(false)
  const trigger=$('playGoals')
  if(!trigger || !view.fixture || A.key(view.fixture)!==A.key(f))return focusControl($('league')||$('checkSource'))
  GoalReplay.start(trigger,view.fixture===f?frames:A.goalFrames(view.fixture))
 }
 loadBadges($('detail'))
 RecordsView.match($('detail'),games,f,Season.startMonth())
 const tabs=[['numbers','주요 지표'],['duel','양 팀 비교'],['tactics','전술'],['lineup','선수 기록'],['form','최근 흐름']]
 const formGuide=view.recent.slice(0,5).reverse()
 const formStrip=`<span class="form-strip" aria-hidden="true">${formGuide.map(outcome).join('')}</span>`
 $('detail').insertAdjacentHTML('beforeend',`
 ${Stands.result(f)}${Community.match(f)}
 <div class="tabs" role="group" aria-label="경기 상세">${tabs.map(([id,label])=>`<button data-detail="${id}" aria-controls="sheet">${label}${id==='form'?formStrip:''}</button>`).join('')}
 ${goals.length?`<button id="toggleGoals" aria-expanded="${showGoals}" aria-controls="scorers">득점자</button>`:''}
 <button class="skip" id="toSelection">선택한 경기로 이동</button>
 <small>${esc(selectorLabel())}</small></div>
 ${view.sameDay.length?`<p class="muted">같은 날짜의 다른 ${view.sameDay.length}경기는 순서를 알 수 없어 집계에서 제외했습니다.</p>`:''}
 <div id="sheet"></div>`)
 $('detail').querySelector('[data-detail=form]').title=`선택 경기까지 ${formGuide.length}경기 · ${formGuide.map(verdict).join(' → ')}`
 showDetail()
}
function showDetail(){
 const f=view.fixture
 if(!f)return
 for(const b of $('detail').querySelectorAll('[data-detail]'))b.setAttribute('aria-pressed',String(b.dataset.detail===detail))
 const draw={numbers,duel,tactics,lineup,form}
 draw[detail](f)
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
const metricTone=(change,against)=>!change?'neutral':(against?-change:change)>0?'gain':'loss'
function metricRow(metric){
 const {current,samples,count,sum,units,average,change}=A.compare(view,metric)
 const rate=!!metric.denominator,unit=metric.unit||'회'
 const diff=change==null?null:Number(change.toFixed(1))
 const deltaText=diff==null?'—':`${diff>0?'+':''}${diff.toFixed(1)}${rate?'%p':unit}`
 const tone=metricTone(diff,metric.against)
 const timeline=[...samples].reverse().concat(current)
 const max=Math.max(1,...timeline.map(x=>x.value??0))
 const bars=timeline.map(x=>`<i class="${x.reason?'missing':''}" style="height:${x.reason||!x.value?2:Math.max(3,Math.round(x.value/max*24))}px"></i>`).join('')
 const note=!count?'비교 가능한 기록이 없습니다.':rate?`합계 ${sum} / ${units} · 유효한 경기의 합산 비율`:`총 ${sum}${unit} · ${count}경기 평균`
 const currentText=showMetric(current.value,rate)
 const averageText=showMetric(average,rate,true)
 const label=`${metric.group} ${metric.label}, 이번 ${current.reason||currentText}, 직전 평균 ${average==null?'없음':averageText}, 차이 ${diff==null?'비교 불가':deltaText}, 유효 ${count}경기, 전체 ${samples.length}경기`
 return `<details class="metric" data-metric="${metric.id}">
 <summary class="metric-grid" aria-label="${label}">
 <span>${arrow}${metric.label}</span><span class="bars" aria-hidden="true">${bars}</span>
 <strong>${currentText}</strong><span>${averageText}</span>
 <b class="${tone}">${deltaText}</b><small>${count} / ${samples.length}</small></summary>
 <div class="sample-list"><b>${note}</b>${sampleRow(current,rate,true)}
 ${samples.map(x=>sampleRow(x,rate)).join('')}</div></details>`
}
function numbers(f){
 const n=view.prior.length
 const subtitle=n?`직전 ${n}경기와 비교`:'이전 경기 없음'
 const groups=['공격','수비','효율']
 const pair=A.rematch(games,f)
 const paths=['M4 16 16 4M6 4h10v10M4 10l6-6M10 16l6-6','M10 2 17 5v5q0 5-7 8-7-3-7-8V5Z M7 10l2 2 4-5','M2 15h3V9H2zM9 15h3V6H9zM16 15h2V3h-2z']
 $('sheet').innerHTML=`<div class="section-title"><h3>${esc(team(f).name)} <span>${subtitle}</span></h3>
 <div class="rm-entry"><small>지표를 펼쳐 경기별 기록 보기</small>${Rematch.entry(pair)}</div></div>
 <div class="metric-grid metric-head"><span>지표</span><span>이전 → 이번</span><span>이번</span>
 <span>직전 평균</span><span>차이</span><span>유효 / 전체</span></div>
 ${groups.map((group,i)=>`<section class="metric-group"><h4><svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[i]}"/></svg>${group}</h4>
 <div>${A.metrics.filter(m=>m.group===group).map(metricRow).join('')}</div></section>`).join('')}
 <p class="muted">직전 평균은 선택 경기를 제외한 유효 경기 기준입니다. 비율은 합산해 계산합니다. 승부차기는 별도로 판독하지 않습니다.</p>`
 if(pair.previous)$('openRematch').onclick=()=>Rematch.open(pair)
}
function duel(f){
 const [h,a]=f.sides
 const stats=[['슈팅',x=>x.shots],['유효 슈팅',x=>x.on_target],['유효 슈팅률',x=>ratio(x.on_target,x.shots),true],['패스 시도',x=>x.passes],['패스 성공',x=>x.completed],['패스 성공률',x=>ratio(x.completed,x.passes),true]]
 $('sheet').innerHTML=`<div class="vs"><span>${esc(h.name)}</span><span>${esc(a.name)}</span></div>
 ${stats.map(([name,fn,p])=>compare(name,fn(h),fn(a),p)).join('')}
 <div class="footnote"><span>저장된 전술</span> ${esc(f.tactics?.[0]||'미확인')}<button id="seeTactics">배치와 변경 기록 보기 ${arrow}</button></div>`
}
const atMinute=x=>x.minute==null?'시각 미확인':x.minute===0?'킥오프':`약 ${x.minute}${x.added?'+'+x.added:''}′`
const pair=(a,unit='')=>a?`${a[0]}${unit} – ${a[1]}${unit}`:'—'
function roles(a){
 if(!a?.played)return '—'
 const start=a.starting_role|| (a.on_minute?`${a.on_minute}′ 투입`:'—')
 const last=a.off_minute?`${a.off_minute}′ 교체 아웃`:a.last_role
 return esc(last && last!==start?`${start} → ${last}`:start)
}
function formationPitch(shape,title,side){
 if(!shape)return `<div class="shape-field missing">${esc(title)} · 배치 미확인</div>`
 const groups=A.roleLines
 const dot=(x,y,role)=>`<g transform="translate(${x} ${y})"><circle r="11"/><text y="3">${esc(role)}</text></g>`
 const rows=groups.map((names,i)=>{
  const line=names.flatMap(name=>shape.roles.filter(role=>name===role))
  const central=line.filter(role=>!/[LR]$/.test(role)).length
  let offset=0
  return line.map(role=>{
   const x=role.endsWith('L')?20:role.endsWith('R')?172:96+(offset++-(central-1)/2)*34
   return dot(x,159-i*32,role)
  }).join('')
 }).join('')
 return `<figure class="shape-field c${side}">
 <figcaption><span>${esc(title)}</span><b>${esc(shape.name)}</b></figcaption>
 <svg viewBox="0 0 192 210" role="img" aria-label="${esc(title)} ${esc(shape.name)} · GK ${esc(shape.roles.join(' '))}">
 <g stroke="currentColor" stroke-opacity=".32" fill="none">
 <rect x="3" y="3" width="186" height="204"/><circle cx="96" cy="105" r="22"/>
 <path d="M3 105h186M48 3v41h96V3M70 3v16h52V3M48 207v-41h96v41M70 207v-16h52v16"/>
 </g><g class="outfield">${rows}</g><g class="keeper">${dot(96,191,'GK')}</g></svg></figure>`
}
function tactics(f,side=f.us,chosen=-1){
 const t=f.formations?.[side]
 const method=SeasonAnalysis.playMode(f)
 const report=side===f.us&&!offline?SeasonAnalysis.segments(f,'','',method==='instant'?'regular':''):null
 const timed=report?.rows.length>0
 const {rows,valid,unassigned}=A.phases(f,side)
 const before=t?.opening,after=t?.closing
 const buttons=f.sides.map((s,i)=>`<button id="shapeSide${i}" data-side="${i}" aria-pressed="${side===i}">${esc(s.name)} <small>${i?'원정':'홈'}${i===f.us?' · 내 팀':''}</small></button>`).join('')
 const switcher=`<div class="team-switch" role="group" aria-label="전술 분석 팀">${buttons}</div>`
 if(!before){
  $('sheet').innerHTML=switcher+empty('선발 배치를 확인하지 못했습니다. Windows 앱에서 세이브 분석을 마친 뒤 다시 확인하세요.')
  return
 }
 const current=rows[chosen]
 const fields=`<div class="fields">${formationPitch(before,'선발',side)}
 ${formationPitch(current?.shape||after,current?atMinute(current):'마지막',side)}</div>`
 const goalSummary=unassigned.length?`<p class="uncertain">변경 전후 순서 미확인 · ${unassigned.map(g=>`${g.minute}${g.added?'+'+g.added:''}′ ${esc(f.sides[g.side].name)}`).join(', ')}</p>`:''
 const timeline=rows.map((x,i)=>{
  const y=rows[i+1]
  const start=atMinute(x)
  const end=valid?(y?atMinute(y):'종료'):''
  const changed=rows[i-1]?.shape.name===x.shape.name
  const label=changed?'위치 조정':i?'배치 변경':'선발'
  const cell=`<span class="phase-time">${start}${end?` – ${end}`:''}</span>
  <span><b>${esc(x.shape.name)}</b><small>${label}</small></span>${valid?`<strong>${pair(x.score)}</strong>`:''}
  ${x.tactic?`<small class="preset">${esc(x.tactic)}</small>`:''}`
  return i?`<button class="phase" id="phase${i}" data-phase="${i}" aria-pressed="${chosen===i}">${cell}</button>`:`<div class="phase">${cell}</div>`
 }).join('')
 const summary=report?.cut?`${report.cut.at} ${report.cut.reason} 전까지 전술별로 집계합니다.`
  :t?.no_orders?'전술 전환 기록이 없어 중간에 사용한 전술을 확인할 수 없습니다.'
  :timed&&!valid?'포메이션을 유지한 전술 변경도 아래 사용 구간에 표시합니다.'
  :!after?'마지막 배치는 확인할 수 없습니다. 인원수나 위치 기록이 불완전합니다.'
  :valid?'변경 시각은 추정치입니다. 변경 전후 1분 이내의 득점은 구간에서 제외합니다.'
  :rows.length>1?'변경 시각이나 마지막 배치를 대조할 수 없어 구간별 득실을 보류했습니다.'
  :before.name!==after.name||before.roles.join()!==after.roles.join()?'선발과 마지막 배치가 다릅니다. 변경 시점은 저장 기록에서 확인되지 않습니다.'
  :'선발과 마지막 대형이 같습니다. 두 시점 사이의 변경 여부는 확인되지 않습니다.'
 $('sheet').innerHTML=`${switcher}<div class="tactics-body" data-shape-side="${side}" data-stage="${chosen}">
 <div>${fields}${current?'<button id="showClosing">마지막 배치 보기</button>':''}</div>
 <section class="phase-list ${valid?'verified':''}">
 <h3>포메이션 변화 <small>${side===f.us?SeasonAnalysis.playLabels[method]:'세이브 기준'}</small></h3>
 <div class="phase phase-head"><span>${valid?'구간':'시점'}</span><span>포메이션</span>${valid?'<span>골 · 홈 – 원정</span>':''}</div>
 ${timeline}${goalSummary}<p class="muted">${summary}</p>
 ${timed?'':(t.preset_candidates||[]).map(c=>`<p class="muted">배치 유지 · 전술명 기록 · ${c.minute==null?'시각 미확인':c.minute+(c.added?'+'+c.added:'')+'분'} · ${esc(c.tactic)}</p>`).join('')}
 ${rows.length>1?'<p class="hint-link">변경 행을 누르면 해당 시점의 배치를 볼 수 있습니다.</p>':''}</section></div>
 ${report?(timed?(report.regular?'<h3>선발별 정규시간</h3>':'<h3>전술 사용 구간</h3>'):'')+Season.intervalTable(report):''}
 <p class="muted">골키퍼를 제외하고 수비 · 윙백/수비형 미드필더 · 중원 · 공격형 미드필더 · 공격 순으로 셉니다. 전술 이름과 숫자가 다를 수 있습니다. 구간 점유율은 실시간 탭의 관측 기록에서 확인하세요.</p>
 ${side===f.us?`<details data-metric="positions" class="position-log"><summary>선수별 위치와 교체 기록</summary>
 ${f.lineup.filter(a=>a.played).map(a=>`<div class="line"><button data-player="${A.playerKey(a.uid)}">${face(a)}${esc(a.name)}</button><b>${roles(a)}</b></div>`).join('')}</details>`:''}`
}

function lineup(f){
 const goals=sum(f.lineup.filter(p=>p.played),p=>p.goals)
 $('sheet').innerHTML=`<div class="scroll"><table><thead><tr><th>${esc(team(f).name)}</th><th>출전</th><th>골</th><th>도움</th><th>슈팅</th><th>유효</th><th>패스 성공/시도</th><th>성공률</th><th>체/경</th><th>위치 · 교체</th></tr></thead>
 <tbody>${f.lineup.map(p=>`<tr><td><button data-player="${A.playerKey(p.uid)}">${face(p)}${esc(p.name)}</button></td><td>${position(p)}</td>
 ${[p.goals,p.assists,p.shots,p.on_target,`${p.completed} / ${p.passes}`,pct(ratio(p.completed,p.passes))].map(v=>`<td>${p.played?num(v):'—'}</td>`).join('')}
 <td>${pct(p.condition)}</td><td>${roles(p)}</td></tr>`).join('')}</tbody></table></div>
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
 <div class="legend"><span>홈 – 원정</span><i></i>슈팅 <i></i>허용 슈팅</div>
 ${list.map(x=>`<button data-match="${esc(A.key(x))}" class="recent">${outcome(x)}<span>${fmtDate(x.date).slice(5)}</span>
 <b>${esc(opponent(x).name)} <small>${versus(x)}</small></b>${score(x)}
 <div><i style="width:${team(x).shots/max*100}%"></i><i style="width:${opponent(x).shots/max*100}%"></i></div>
 <span>${team(x).shots} / ${opponent(x).shots}</span></button>`).join('')}
 <p class="muted">승무패는 저장된 득점 기준입니다. 승부차기는 따로 판독하지 않습니다.</p>`
}

const columns=[['name','선수'],['position','포지션'],['ca','CA'],['change','직전 대비'],['pa','PA'],['named','명단'],['starts','선발'],['subs','교체'],['goals','골'],['assists','도움']]
const smallTable=matchMedia('(max-width:1060px)')
let rosterNoticeKey='', rosterAction=''
function updateRosterNotice(){
 const box=$('rosterNotice')
 if(!box)return
 const s=statusData?.sources
 const warning=!offline&&!seasonOrigin?.live&&s?.html_warning
 const offer=warning&&window.chrome?.webview&&s.html_offer
 const key=warning?JSON.stringify([s.html_revision,s.html_file,s.html_modified_unix_ms,warning,offer?.id]):''
 if(key!==rosterNoticeKey){rosterAction='';rosterNoticeKey=key}
 box.hidden=!warning||rosterAction==='dismissed'
 $('showRosterNotice').hidden=!warning||!box.hidden
 if(box.hidden)return
 const confirming=rosterAction==='confirm'
 const sending=rosterAction==='sending'
 const prompt=confirming&&offer
  ?`${offer.file} 전체 ${offer.players}명으로 기존 ${squad?.players?.length??0}명을 교체할까요? 이 파일이 전체 명단일 때만 적용하세요.`
  :rosterAction==='busy'?'명단 교체 요청을 보내지 못했습니다. 잠시 후 다시 시도하세요.':warning
 write($('rosterText'),prompt)
 const apply=$('applyRoster')
 apply.hidden=!offer
 apply.disabled=sending
 write(apply,sending?'교체 중…':confirming?'교체 확정':'최신 전체 명단으로 교체')
 $('dismissRoster').disabled=sending
 write($('dismissRoster'),confirming?'취소':'닫기')
}
function rosterCommand(id){
 const offer=statusData?.sources?.html_offer
 if(id==='dismissRoster')rosterAction=rosterAction==='confirm'?'':'dismissed'
 else if(id==='showRosterNotice')rosterAction=''
 else if(offer&&!offline&&!seasonOrigin?.live&&window.chrome?.webview){
  if(rosterAction==='confirm'){
   rosterAction='sending'
   try{window.chrome.webview.postMessage({replace_roster:offer.id})}
   catch{rosterAction='busy'}
  }else rosterAction='confirm'
 }
 updateRosterNotice()
 if(rosterAction==='dismissed')focusControl($('showRosterNotice'))
 if(id==='showRosterNotice')focusControl($('dismissRoster'))
}
const sortIcon='<svg width="10" height="9" viewBox="0 0 10 9" aria-hidden="true"><path fill="currentColor" d="M0 2L5 8L10 2"/></svg>'
const KitStudio=(()=>{
 let current=null,dialog
 function refresh(){
  const button=$('clubKits')
  const active=current&&save?.club_id===542&&current.stamp===save.file_modified_unix_ms
  if(button)button.hidden=!active
  if(!active)dialog?.close()
 }
 function open(){
  if(!current||current.stamp!==save?.file_modified_unix_ms)return
  const {year,images,count,sponsor}=current
  dialog=document.createElement('dialog')
  dialog.id='chelseaStudio'
  dialog.setAttribute('aria-labelledby','studioTitle')
  dialog.innerHTML=`<form method="dialog"><button aria-label="닫기" autofocus>닫기</button></form>
   <small>CHELSEA FC　/　${year}–${String(year+1).slice(-2)}</small>
   <h2 id="studioTitle">첼시 유니폼</h2>
   <div class="studioShirts">${['홈','원정','서드'].map((name,i)=>
    `<figure><img alt="${name} 유니폼" src="data:image/png;base64,${esc(images[i])}"><figcaption>${name}</figcaption></figure>`).join('')}</div>
   <p>${sponsor==='samsung'?'SAMSUNG · 계약 '+(year-2116)+'/7시즌':'YOKOHAMA'}　·　프로필 ${count}명 적용</p>
   <footer>7월 1일 이후 첫 저장 시 자동으로 바뀝니다. FM에서 이전 유니폼이 보이면 스킨을 다시 불러오세요.</footer>`
  dialog.addEventListener('close',e=>e.target.remove(),{once:true})
  document.body.append(dialog)
  dialog.showModal()
 }
 return {refresh,open,receive(value){current=value;refresh()}}
})()
function players(){
 const groups=[['','현재 명단'],['named','기간 내 경기 명단'],['team','주요 팀'],['changed','기량 변동'],['played','기간 내 출전'],['prospect','21세 이하']]
 if(group==='faces'&&!Faces.available())group=''
 $('page').innerHTML=`<section class="roster"><div class="toolbar"><h1>선수단 <span id="count" role="status"></span></h1>
 <label class="search">${searchIcon}<input id="query" value="${esc(query)}" type="search" placeholder="선수 검색" aria-label="선수 이름 검색" autocomplete="off"></label>
 <select id="group" aria-label="선수 필터">${groups.map(([k,t])=>`<option value="${k}" ${group===k?'selected':''}>${t}</option>`).join('')}
 <option value="faces" ${group==='faces'?'selected':''} ${Faces.available()?'':'hidden'}>페이스팩 등록 선수</option></select></div>
 <div class="hint roster-info"><div><span id="rangeHint"></span><br><span id="abilityHint"></span></div>
 <div class="roster-tools">
 <button id="clubKits" aria-haspopup="dialog" hidden>첼시 유니폼</button>
 ${!offline && window.chrome?.webview?'<button id="openYouth" aria-haspopup="dialog" aria-controls="youthDialog">유망주 생성 조정</button>':''}
 <button id="rc-styles" aria-haspopup="dialog" hidden>닮은꼴 유망주</button>
 <button id="showRosterNotice" aria-controls="rosterNotice" hidden>명단 알림 보기</button>
 <button id="moreColumns">다른 열 보기 →</button></div></div>
 <div id="rosterNotice" hidden><span id="rosterText" role="status"></span>
 <button id="applyRoster" hidden>최신 전체 명단으로 교체</button><button id="dismissRoster">닫기</button></div>
 <div class="scroll" id="table" tabindex="-1"></div></section><aside id="player" aria-label="선수 상세" tabindex="-1"></aside>`
 updateHint()
 playerTable()
}
function updateHint(){
 KitStudio.refresh()
 RecordsView.squadButton($('rc-styles'),save)
 const f=view.fixture
 write($('rangeHint'),f?`${selectorLabel()} · ${f.date.replaceAll('-','.')}까지 ${view.recent.length}경기`:'집계할 경기가 없습니다. 경기 분석에서 범위를 확인하세요.')
 const mode=squad?.save_uids?.length?'명단·CA·PA 자동 갱신':save?.club_id?'명단 HTML · 다음 저장부터 자동 갱신':'CA·PA 저장 기준'
 write($('abilityHint'),`${mode}   ${ts(save?.file_modified_unix_ms)}`)
}
function inGroup(p){
 switch(group){
  case 'named':return p.named>0
  case 'played':return p.appearances>0
  case 'changed':return !!p.change
  case 'team':return !!p.html && p.teamId!=null && p.teamId===(save?.club_id??save?.history?.team_id)
  case 'prospect':return Number(p.html?.['나이'])>0 && Number(p.html['나이'])<=21
  default:return !!p.html
 }
}
let tableRows=[]
const cardIcon='<svg aria-hidden="true" width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><rect x="3.5" y="2" width="13" height="16" rx="2"/><circle cx="10" cy="7" r="2.2"/><path d="M6.5 13c0-3.6 7-3.6 7 0M6.5 15h7"/></svg>'
function playerTable(){
 const rows=group==='faces'?A.players(squad,save,view,true).filter(Faces.has):roster.filter(inGroup)
 rows.sort((a,b)=>{
  const x=a[order],y=b[order]
  if(x==null||y==null)return (x==null)-(y==null)
  const c=typeof x==='string'?x.localeCompare(y):x-y
  return ascending?c:-c
 })
 const cols=smallTable.matches?[columns[0],['appearances','출전'],...columns.slice(8),...columns.slice(2,5),columns[1],...columns.slice(5,8)]:columns
 const cell=(p,k)=>{
  if(k==='name')return `<div class="player-cell">
   <button data-profile="${p.key}" aria-controls="player" title="선수 기록 보기 · 위아래 방향키로 이동">${face(p)}${esc(p.name)}</button>
   <button data-select="${p.key}" aria-haspopup="dialog" aria-label="${esc(p.name)} 선수 카드 보기" title="선수 카드 보기">${cardIcon}</button></div>`
  if(k==='ca'||k==='pa')return `<b class="rating">${level(p[k],200,k)}</b>`
  if((k==='goals'||k==='assists')&&p[k]>0)return `<b class="${k}">${p[k]}</b>`
  if(k==='change')return delta(p.change)
  if(k==='named')return p.named||'—'
  return esc(p[k])
 }
 const table=$('table')
 table.innerHTML=`<table aria-label="선수별 기록"><thead><tr>${cols.map(([k,l])=>`<th scope="col" ${k===order?`aria-sort="${ascending?'ascending':'descending'}"`:''}>${k==='appearances'?l:`<button data-sort="${k}">${l}${order===k?sortIcon:''}</button>`}</th>`).join('')}</tr></thead>
 <tbody>${rows.map(p=>`<tr data-select="${p.key}">
 ${cols.map(([k])=>`<td>${cell(p,k)}</td>`).join('')}</tr>`).join('')}</tbody></table>
 <div id="noPlayers" class="empty" hidden>
 ${roster.length?'조건에 맞는 선수가 없습니다.<br><button id="resetPlayers">검색과 필터 초기화</button>':'선수단 명단을 확인할 수 없습니다.'+checkSource}</div>`
 const nodes=table.querySelectorAll('tbody tr')
 tableRows=rows.map((p,i)=>({p,node:nodes[i]}))
 selectedRow=null
 filterPlayers(true)
}
function filterPlayers(force=false){
 const q=A.fold(query)
 let first,selected,count=0
 for(const row of tableRows){
  const visible=row.p.search.includes(q)
  if(row.node.hidden===visible)row.node.hidden=!visible
  if(visible){
   count++
   first??=row
   if(row.p.key===focusPlayer)selected=row
  }
 }
 write($('count'),count)
 $('noPlayers').hidden=!!count
 selectPlayer(selected||first,force)
}
function selectPlayer(row,force=false){
 if(!force && selectedRow===row)return
 selectedRow?.node.removeAttribute('aria-selected')
 selectedRow?.node.querySelector('[data-profile]').removeAttribute('aria-current')
 selectedRow=row
 selectedRow?.node.setAttribute('aria-selected','true')
 selectedRow?.node.querySelector('[data-profile]').setAttribute('aria-current','true')
 focusPlayer=row?.p.key
 infoPlayer()
 $('player').scrollTop=0
}
function updateTrend(){
 const panel=$('trendHistory')
 if(!panel)return
 const history=trends[selectedRow?.p.uid]||[]
 panel.innerHTML=history.length>1?`<h3>기량 변화 <small>저장 ${history.length}회</small></h3><div class="history">${history.map(([time,ca])=>`<span title="${ts(time)}">${ca}</span>`).join('')}</div>`:''
}
function infoPlayer(){
 const p=selectedRow?.p
 if(!p){
  $('player').innerHTML=(rosterContext?'<button id="backMatch">선택 경기로 돌아가기</button>':'')+empty('선택한 선수가 없습니다.')
  return
 }
 const line=(k,v)=>`<div class="line"><span>${k}</span><b>${v}</b></div>`
 const f=view.fixture
 const a=p.entries.find(x=>x.g===f)?.a
 const entries=p.entries.filter(x=>x.g!==f)
 const historyRow=({g,a})=>`<button data-jump="${esc(A.key(g))}" class="person-game">
 <span>${fmtDate(g.date)}</span><b>${esc(opponent(g).name)}</b><span>${position(a)}</span><b>${pct(a.condition)}</b></button>`
 const linked=p.linked==='future_link_candidate'?'합류 예정 후보 · 세이브 기준':'세이브 연결 · 내보낸 명단에 없음'
 const membership=squad?.save_uids?.length?({first_team:'1군',loan_out_candidate:'임대 중',other_squad_candidate:'산하 선수단'})[p.relation]:''
 const label=p.html?[membership,p.position,p.html['국적'],p.html['나이']&&`${p.html['나이']}세`].filter(Boolean).map(esc).join(' · '):p.linked?linked:'경기 기록 · 현재 명단에 없음'
 const stats=a?.played?`${line('골 / 도움',`${a.goals} / ${a.assists}`)}${line('슈팅 / 유효',`${a.shots} / ${a.on_target}`)}
 ${line('패스 성공/시도',`${a.completed} / ${a.passes} · ${pct(ratio(a.completed,a.passes))}`)}`:''
 const ability=(p.html||p.linked)?`<div class="ability">
 <span>현재 기량 <b>${level(p.ca,200,'ca')}</b></span>
 <span>잠재 기량 <b>${level(p.pa,200,'pa')}</b></span></div>
 <p class="asof">저장 기준 · ${ts(save?.file_modified_unix_ms)}</p>`:''
 const back=f?`<button id="backMatch">${arrow}선택 경기로 돌아가기</button>`:''
 const selected=f?`<section class="appearance">
 <h3>${esc(opponent(f).name)} <small>${fmtDate(f.date)} · ${versus(f)}</small></h3>
 ${line('출전',position(a))}${a?.played?line('위치 · 교체',roles(a)):''}${stats}${a?line('당시 체/경',pct(a.condition)):''}</section>`:''
 $('player').innerHTML=`<div class="bio"><div class="bio-heading">${face(p,true)}${iconShirt(0)}<div><h2><button id="profileName" aria-haspopup="dialog" aria-controls="matchday">${esc(p.name)} <span>카드 보기</span></button></h2><p>${label}</p></div></div>
 ${rosterContext?'':ability}</div>
 <div class="profile">${rosterContext?back:'<button id="backList">'+arrow+'선수 목록으로 돌아가기</button>'}
 ${selected}${rosterContext?ability:back}
 ${f?`<section class="totals">
 <h3>선택 경기까지 ${view.recent.length}경기</h3>
 ${line('명단 확인',`${p.named} / ${view.recent.length}경기`)}
 ${p.named?`${line('선발 / 교체 / 미출전',`${p.starts} / ${p.subs} / ${p.named-p.starts-p.subs}`)}
 ${line('골 / 도움',`${p.goals} / ${p.assists}`)}`:'<p class="muted">이 기간의 경기 명단에서 확인되지 않았습니다.</p>'}
 </section><h3>이전 경기 명단 <small>체/경</small></h3>
 ${entries.slice(0,5).map(historyRow).join('')||'<p class="muted">선택한 범위에 이전 기록이 없습니다.</p>'}
 ${entries.length>5?`<details id="olderGames"><summary id="moreAppearances">이전 ${entries.length-5}경기 더 보기</summary>${entries.slice(5).map(historyRow).join('')}</details>`:''}`:''}
 ${p.html?`<h3>저장 시점의 기량</h3>
 ${line('이전 저장 대비',delta(p.change))}${p.base!=null?line('HTML 대비',delta(p.base)):''}${line('PA − CA',num(p.growth))}
 ${save?.compared_save_unix_ms?line('이전 저장',ts(save.compared_save_unix_ms)):''}
 <div id="trendHistory"></div>
 ${offline?'<p class="muted">전체 기량 이력은 Windows 앱에서 확인할 수 있습니다.</p>':''}
 ${p.html['현재 기량']!=null?`<h3>내보낸 명단 <small>${esc(squad.date_hint||'HTML')}</small></h3>
 ${Object.entries(p.html).filter(([k])=>!['이름','포지션','국적','나이'].includes(k)).map(([k,v])=>line(esc(k),esc(v||'—'))).join('')}`:'<p class="muted">세이브에서 새로 확인한 선수입니다.</p>'}`:''}
 ${line('선수 ID',num(p.uid))}</div>`
 RecordsView.player($('player'),p,view.history,Season.startMonth())
 Community.player($('player'),p)
 updateTrend()
}

const liveStats=[['shots','슈팅'],['on_target','유효 슈팅'],['possession','점유율']]
function observationOptions(current){
 const options=$('observation')
 const records=observedHistory.filter(o=>o.first_seen_unix_ms!==current?.first_seen_unix_ms)
 const signature=records.map(o=>o.first_seen_unix_ms).join(',')
 options.hidden=!records.length
 if(options.dataset.ids!==signature){
  options.dataset.ids=signature
  const selected=options.value
  options.innerHTML='<option value="">최근 전광판</option>'+records.map(o=>`<option value="${esc(o.first_seen_unix_ms)}">${ts(o.first_seen_unix_ms)} · ${esc(o.home)} – ${esc(o.away)}</option>`).join('')
  if(records.some(o=>String(o.first_seen_unix_ms)===selected))options.value=selected
 }
 return records.find(o=>String(o.first_seen_unix_ms)===options.value)
}
function observationRows(o){
 const header=['첫 관측','포메이션','골','슈팅','유효','점유율']
 const body=(o.formations||[]).map((points,side)=>{
  if(!points.length)return ''
  const rows=A.observedPhases(o,side).map(({point,until,goals,shots,target,possession})=>`<tr>
   <td>${esc(point.clock)}<small> → ${esc(until||'최근')}</small></td><td><b>${esc(point.name)}</b></td>
   <td>${pair(goals)}</td><td>${pair(shots)}</td><td>${pair(target)}</td><td>${pair(possession,'%')}</td></tr>`).join('')
  return `<h3>${esc(side?o.away:o.home)} <small>${side?'원정':'홈'}</small></h3>
   <div class="scroll" data-observed-side="${side}"><table><thead><tr>${header.map(k=>`<th>${k}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>`
 }).join('')
 return body?`<h2>포메이션 관측 <small>홈 – 원정</small></h2>${body}
 <p class="muted">팀과 배치가 연속으로 보인 첫 시각입니다. 실제 변경은 더 일렀을 수 있습니다. 골·슈팅·유효 슈팅은 관측 사이의 증가량, 점유율은 첫 관측 시점의 화면 값입니다. 경계에서 확인할 수 없는 값은 —로 표시합니다.</p>`
 :'<p class="muted">전광판과 함께 팀 이름과 포메이션이 두 번 연속 보이면 기록합니다. 화면에 표시되지 않은 변경은 저장 후 전술 탭에서 확인하세요.</p>'
}
function updateObservations(o){
 const pane=$('shapeObservations')
 const last=o.formations?.map(points=>points.at(-1))||[]
 for(const [i,id] of ['homeShape','awayShape'].entries()){
  const x=last[i]
  write($(id),x?`${x.name} · ${x.clock} 관측`:'배치 미확인')
 }
 const model=JSON.stringify([o.first_seen_unix_ms,last])
 if(model!==observationModel){
  observationModel=model
  // Preserve the table while only the clock and counters advance.
  const offsets=[...pane.querySelectorAll('.scroll')].map(x=>x.scrollLeft)
  pane.innerHTML=observationRows(o)
  pane.querySelectorAll('.scroll').forEach((x,i)=>x.scrollLeft=offsets[i]||0)
 }else{
  for(const box of pane.querySelectorAll('[data-observed-side]')){
   const last=A.observedPhases(o,Number(box.dataset.observedSide)).at(-1)
   const row=box.querySelector('tbody tr:last-child')
   write(row.querySelector('small'),' → '+(last.until||'최근'))
   for(const [i,key] of ['goals','shots','target'].entries())write(row.cells[2+i],pair(last[key]))
  }
 }
}
function live(){
 observationModel=''
 $('page').innerHTML=`<section class="live-wrap">
 <h1>실시간 <span id="connectionLabel"></span></h1>
 <select id="observation" aria-label="포메이션 관측 기록" hidden></select>
 <p id="liveHint" class="hint" role="status"></p>
 <section id="liveWaiting" class="waiting" hidden>
 <h2>${offline?'저장된 경기 분석':'전광판 대기'}</h2>
 <p>${offline?'이 보고서에는 저장 시점의 기록만 포함됩니다.':'FM에서 경기를 열고 양 팀 이름과 점수가 있는 전광판을 화면에 표시하세요. 저장된 경기 기록은 경기 분석에서 볼 수 있습니다.'}</p>
 ${checkSource}</section>
 <div id="observed" hidden>
 <h2><span id="boardHeading">최근 전광판</span> <small id="lastSeen"></small></h2>
 <div class="board"><div class="scores"><div class="club">${iconShirt(0)}<div><h3 id="home"></h3><small id="homeShape"></small></div></div>
 <div class="final"><div id="liveScore" role="status"></div><small id="clock"></small></div>
 <div class="club">${iconShirt(1)}<div><h3 id="away"></h3><small id="awayShape"></small></div></div></div></div>
 <div class="measures">${liveStats.map(([key,label])=>`<div id="${key}">${compare(label,null,null)}<small></small></div>`).join('')}</div>
 <section id="shapeObservations"></section>
 <h2>점수 변화 관측</h2><div id="changes"></div><p id="noChanges" class="muted">기록된 점수 변화가 없습니다.</p>
 <p class="muted">점수는 화면에서 읽은 잠정값입니다. 경기 분석은 세이브에서 확인한 기록을 사용합니다.</p>
 </div></section>`
}
function updateLive(c){
 const r=statusData,archive=observationOptions(r?.observed),o=archive||r?.observed
 write($('connectionLabel'),`${c.label} · ${c.board}`)
 const message=offline?'실시간 기록은 Windows 앱에서 확인하세요.'
  :c.stale?'새 화면을 기다리고 있습니다. 마지막으로 확인한 기록을 표시합니다.'
  :r?.state==='paused'?'FM 창을 복원하면 화면 읽기가 재개됩니다.'
  :!c.online?r?.status||'FM 창을 확인하고 있습니다.'
  :!r.screen?.board?'전광판이 보이면 경기 기록을 이어갑니다.'
  :c.board==='기록 보류'?'다시 보기 등 확인이 필요한 장면은 기록에서 제외합니다.':'화면에서 전광판을 읽고 있습니다.'
 write($('liveHint'),archive?'보관된 화면 관측 기록입니다. 최근 전광판을 선택하면 현재 수집 화면으로 돌아갑니다.':message)
 write($('boardHeading'),archive?'보관한 전광판':'최근 전광판')
 const hidden=offline||!o
 $('liveWaiting').hidden=!hidden
 if($('observed').hidden!==hidden)$('observed').hidden=hidden
 if(hidden)return
 updateObservations(o)
 write($('lastSeen'),ts(o.last_seen_unix_ms))
 write($('home'),o.home)
 write($('away'),o.away)
 write($('liveScore'),o.score.join(' – '))
 write($('clock'),o.result_confirmed?'종료 확인':o.clock||'결과 미확인')
 for(const [key] of liveStats){
  const node=$(key),m=o[key]
  const [a,b]=m?.values||[]
  node.querySelectorAll('strong').forEach((e,i)=>{
   const x=i?b:a
   write(e,key==='possession'?pct(x):num(x))
  const bar=node.querySelectorAll('i')[i],width=Number((a+b?100*x/(a+b):0).toFixed(3))+'%'
   if(bar.style.width!==width)bar.style.width=width
  })
  write(node.querySelector('small'),m?'확인 '+ts(m.observed_unix_ms):'패널 미확인')
 }
 const changes=$('changes')
 const list=o.score_changes||[]
 $('noChanges').hidden=!!list.length
 while(changes.children.length>list.length)changes.lastChild.remove()
 list.forEach((v,i)=>{
  if(!changes.children[i])changes.insertAdjacentHTML('beforeend','<div class="line"><span></span><b></b></div>')
  const row=changes.children[i]
  write(row.firstChild,`${v.clock||'시각 미확인'} · ${ts(v.observed_unix_ms)}`)
  write(row.lastChild,v.score.join(' – '))
 })
}

function sources(){
 const group=(title,labels)=>`<section><h2>${title}</h2><dl>${labels.map(x=>`<div class="line"><dt>${x}</dt><dd></dd></div>`).join('')}</dl></section>`
 const label=document.querySelector(`#mainnav [data-page="${sourceOrigin}"]`).textContent.trim()
 $('page').innerHTML=`<div class="live-wrap"><button id="returnSource">${arrow}이전 화면 · ${esc(label)}</button>
 <h1>수집 상태와 자료 출처 <span>FM20 Companion /*VERSION*/</span></h1>
 <div class="sources-grid">
 ${group('FM 화면',['FM 연결','전광판','마지막 전광판 확인','마지막 화면 확인','상태'])}
 ${group('게임 저장본',['저장 파일','수정 시각','가져온 시각','선수 연결','상세 경기'])}
 ${group('선수단과 이력',['명단 기준','HTML 수정 시각','세이브 이력'])}
 <section><h2>기록 읽는 법</h2>
 <p>명단과 기량은 같은 경력의 저장본을 기준으로 갱신합니다. 급료와 계약은 마지막 HTML 기준입니다.</p>
 <p>체/경은 해당 경기의 표시값입니다. 자료가 없거나 검증을 보류한 값은 ‘—’로 표시하고 집계에서 제외합니다.</p></section></div></div>`
}
function updateSources(c=A.connection(statusData,offline)){
 const r=statusData
 const values=[c.label,c.board,ts(r?.observed?.last_seen_unix_ms),ts(r?.last_success_unix_ms),
  offline?'오프라인 분석':r?.status,save?.source,ts(save?.file_modified_unix_ms),ts(save?.imported_unix_ms),
  `현재 ${squad?.players.length||0}명 · 세이브 연결 ${save?.players.length||0}명`,`${games.length}경기 · 검증 보류 ${save?.history?.skipped??0}경기`,
  squad?.save_uids?.length?'세이브 자동 갱신':squad?.source,ts(squad?.file_modified_unix_ms),r?.history_error||(!offline && Object.keys(trends).length?'SQLite 저장됨':'—')]
 document.querySelectorAll('.source dd').forEach((node,i)=>write(node,values[i]))
}

function restoreRoster(){
 if(!rosterContext)return
 const saved=rosterContext
 query=saved.query;group=saved.group;order=saved.order;ascending=saved.ascending;focusPlayer=saved.focusPlayer
 rosterContext=null
 if($('query')){
  $('query').value=query
  $('group').value=group
 }
}
function useTable(table){
 save=table.save
 squad=table.squad
 games=save?.history?.matches||[]
 trends=table.trends||{}
 logos=table.logos||{}
}
function openSeasonMatch(f,table){
 const live=table?{save,squad,trends,logos}:null
 seasonOrigin={live,filters:{...filters},pinned:view.pinned,previousMatch,detail,trail:trail.splice(0),focusPlayer,matchQuery}
 matchQuery=''
 if(table)useTable(table)
 filters.league=f.competition
 filters.venue=''
 previousMatch=null
 detail='numbers'
 setScope(A.key(f))
 navigate('match')
 focusControl($('backSeason'))
}
function leaveSeasonMatch(){
 const from=seasonOrigin
 seasonOrigin=null
 if(from.live){
  useTable(from.live)
  Training.observe(null)
 }
 Object.assign(filters,from.filters)
 if(!games.some(g=>g.competition===filters.league))filters.league=''
 trail.splice(0,trail.length,...from.trail)
 previousMatch=from.previousMatch
 detail=from.detail
 focusPlayer=from.focusPlayer
 matchQuery=from.matchQuery
 setScope(from.pinned)
}
function navigate(next){
 if(page==='social'&&next!=='social')Community.clear()
 Rematch.close(false)
 if(next==='source'&&page!=='source')sourceOrigin=page
 if(page==='match')rememberMatch()
 if(page==='players' && rosterContext){
  restoreRoster()
  // Resume following only if the match is still the newest one.
  if(!previousMatch?.pinned && view.fixture===view.list[0])view.pinned=null
 }
 if(seasonOrigin && !['match','players'].includes(next))leaveSeasonMatch()
 if(next!=='players'){tableRows=[];selectedRow=null}
 page=next
 if(narrow.matches)window.scrollTo(0,0)
 $('page').scrollTop=0
 render()
 status()
}
function focusMatch(){
 const control=previousMatch?.control
 const target=control && document.querySelector(control)
 focusControl(target||document.querySelector('[data-detail][aria-pressed=true]')||$('league')||$('checkSource'))
}
function backToMatch(){
 navigate('match')
 focusMatch()
}
function jump(key){
 if(!view.list.some(g=>A.key(g)===key))return
 if(page==='match')rememberMatch()
 matchQuery=''
 if(previousMatch?.key && previousMatch.key!==key)trail.push(previousMatch)
 restoreRoster()
 setScope(key)
 previousMatch=null
 detail='numbers'
 page='match'
 tableRows=[];selectedRow=null
 render()
 status()
 focusControl($('backCompare')||document.querySelector('[data-detail]'))
 if(narrow.matches)($('backCompare')||$('detail')).scrollIntoView({block:'start'})
}
function backCompare(){
 Rematch.close(false)
 const state=trail.pop()
 if(!state)return
 Object.assign(filters,state.filters)
 matchQuery=state.matchQuery
 if(!games.some(g=>g.competition===filters.league))filters.league=''
 setScope(state.key,true)
 if(!view.pinned){
  filters.league=''; filters.venue=''
  setScope(null)
  notice='새 저장본에서 비교하던 경기를 찾지 못해 전체 목록을 표시합니다.'
  previousMatch=null
 }else{
  if(!state.pinned && view.fixture===view.list[0])view.pinned=null
  previousMatch=state
 }
 detail=state.detail
 render()
 status()
 focusMatch()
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
function openProfile(){
 selectedRow?.node.scrollIntoView({block:'nearest'})
 $('player').scrollTop=0
 if(narrow.matches)$('player').scrollIntoView({block:'start'})
 focusControl($('profileName'))
}
function chooseGame(b){
 Rematch.close(false)
 if(!$('gameList'))return focusControl($('checkSource'))
 previousMatch=null
 setScope(b.dataset.match)
 updateSelection()
 matchDetail()
 $('detail').scrollTop=0
 revealSelection()
 status()
 return b.isConnected?b:$('gameList').querySelector('[aria-pressed=true]')||$('league')||$('checkSource')
}
document.addEventListener('click',e=>{
 const b=e.target.closest('button,tr[data-select]')||e.target.closest('tr[data-group-row]')?.querySelector('button:enabled')
 if(!b)return
 const d=b.dataset
 if(b.id==='backSeason')return navigate('season')
 if(d.season)return Season.click(b)
 if(d.tr)return Training.click(b)
 if(b.id==='returnSource'){
  navigate(sourceOrigin)
  const action=$('checkSource')
  return focusControl(action?.getClientRects().length?action:document.querySelector(`#mainnav [data-page="${page}"]`))
 }
 if(b.id==='checkSource'){
  navigate('source')
  return focusControl($('returnSource'))
 }
 if(d.page)return navigate(d.page)
 if(b.id==='openYouth')return Youth.open()
 if(b.id==='clubKits')return KitStudio.open()
 if(['applyRoster','dismissRoster','showRosterNotice'].includes(b.id))return rosterCommand(b.id)
 if(b.id==='openMatchday'||b.id==='profileName'){
  GoalReplay.close(false)
  return Matchday.open(view.fixture,games,b.id==='profileName'?selectedRow?.p:null,b)
 }
 if(b.id==='compact')return density(b.getAttribute('aria-pressed')!=='true')
 if(b.id==='backCompare')return backCompare()
 if(b.id==='backMatch')return backToMatch()
 if(b.id==='backList')return focusControl(selectedRow?.node.querySelector('button'))
 if(b.id==='toStats')return focusControl(document.querySelector('[data-detail]'))
 if(b.id==='toSelection'){
  revealSelection()
  return focusControl($('gameList').querySelector('.game[tabindex="0"]')||$('matchQuery'))
 }
 if(b.id==='clearMatch'){
  $('matchQuery').value=matchQuery=''
  updateSelection()
  revealSelection()
  return focusControl($('matchQuery'))
 }
 if(b.id==='toggleGoals'){
  GoalReplay.close(false)
  showGoals=$('scorers').classList.toggle('expanded')
  b.setAttribute('aria-expanded',String(showGoals))
  return
 }
 if(b.id==='moreColumns'){
  const table=$('table')
  table.scrollLeft=table.scrollLeft?0:table.scrollWidth
  return
 }
 if(b.id==='resetPlayers'){
  $('query').value=query=''
  $('group').value=group=''
  playerTable()
  $('table').scrollTo(0,0)
  return focusControl($('query'))
 }
 if(b.id==='resetScope'){
  matchQuery=''
  filters.league=''; filters.venue=''
  changeRange()
  return focusControl($('league'))
 }
 if(b.id==='latest'){
  const pin=view.pinned?null:A.key(view.fixture)
  Rematch.close(false)
  if(!view.fixture || (pin && pin!==A.key(view.fixture)))return focusControl($('league')||$('checkSource'))
  setScope(pin)
  if(!pin)matchQuery=''
  previousMatch=null
  render()
  status()
  return focusControl($('latest'))
 }
 if(d.match)return b.classList.contains('game')?chooseGame(b):jump(d.match)
 if(b.id==='seeTactics'){
  document.querySelector('[data-detail=tactics]').click()
  return
 }
 if(d.side!=null || d.phase || b.id==='showClosing'){
  const side=Number(d.side??document.querySelector('.tactics-body').dataset.shapeSide)
  const playersOpen=document.querySelector('.position-log')?.open
  tactics(view.fixture,side,d.phase?Number(d.phase):-1)
  if(playersOpen && document.querySelector('.position-log'))document.querySelector('.position-log').open=true
  focusControl($(b.id)||$('shapeSide'+side))
  if(d.phase && e.detail && innerWidth<=1060)document.querySelector('.fields')?.scrollIntoView({block:'nearest'})
  return
 }
 if(d.detail){
  Rematch.close(false)
  GoalReplay.close(false)
  if(!view.fixture)return focusControl($('league')||$('checkSource'))
  detail=d.detail
  showDetail()
  // Keep the scoreboard in place unless the sticky tabs cover the new sheet.
  const panel=$('detail'),tabs=panel.querySelector('.tabs')
  if(panel.scrollTop>0)panel.scrollTop-=Math.max(0,tabs.getBoundingClientRect().bottom-tabs.nextElementSibling.getBoundingClientRect().top)
  focusControl(document.querySelector('[data-detail="'+detail+'"]')||$('league')||$('checkSource'))
  return
 }
 if(d.player){
  rosterContext={query,group,order,ascending,focusPlayer,matchKey:A.key(view.fixture)}
  focusPlayer=d.player
  query=''
  group=roster.find(p=>p.key===focusPlayer)?.html?'':'named'
  navigate('players')
  openProfile()
 }
 if(d.select||d.profile){
  selectPlayer(tableRows.find(row=>row.p.key===(d.select||d.profile)))
  if(d.select&&b.tagName==='BUTTON')return Matchday.open(view.fixture,games,selectedRow?.p,b)
  openProfile()
 }
 if(d.jump)jump(d.jump)
 if(d.sort){
  ascending=order===d.sort?!ascending:['name','position'].includes(d.sort)
  order=d.sort
  playerTable()
  focusControl(document.querySelector('[data-sort="'+order+'"]'))
 }
})
function moveInGroup(e,items){
 const index=items.indexOf(e.target)
 const target={ArrowRight:(index+1)%items.length,ArrowLeft:(index+items.length-1)%items.length,Home:0,End:items.length-1}[e.key]
 if(Number.isInteger(target)){e.preventDefault();focusControl(items[target])}
}
document.addEventListener('keydown',e=>{
 if(document.querySelector('.rc-dialog[open],#chelseaStudio[open]'))return
 if($('fontDialog').open||$('youthDialog').open||e.isComposing||e.altKey||e.metaKey||e.ctrlKey)return
 if($('matchday').open){
  if(e.target.matches('[data-edition]'))moveInGroup(e,[...document.querySelectorAll('[data-edition]:enabled')])
  return
 }
 if(e.key==='Escape'){
  if(e.target.id==='matchQuery'&&matchQuery){e.preventDefault();$('clearMatch').click();return}
  if(Rematch.close(true)||GoalReplay.close(true)){e.preventDefault();return}
  if(page==='source')$('returnSource').click()
  else if(page==='players' && rosterContext && e.target.id!=='query')backToMatch()
  else if(page==='match' && trail.length && e.target.tagName!=='SELECT')backCompare()
  else if(page==='match' && seasonOrigin && e.target.tagName!=='SELECT')navigate('season')
 }
 const b=e.target
 if(b.id==='query'&&selectedRow&&['ArrowDown','Enter'].includes(e.key)){
  e.preventDefault()
  return e.key==='Enter'?openProfile():focusControl(selectedRow.node.querySelector('[data-profile]'))
 }
 if(b.matches('#table [data-profile],#table button[data-select]')&&['ArrowUp','ArrowDown','Home','End'].includes(e.key)){
  const rows=tableRows.filter(row=>!row.node.hidden)
  const i=rows.findIndex(row=>row.node===b.closest('tr'))
  const next=({ArrowUp:rows[i-1],ArrowDown:rows[i+1],Home:rows[0],End:rows.at(-1)})[e.key]
  e.preventDefault()
  if(!next)return
  selectPlayer(next)
  return focusControl(next.node.querySelector(b.dataset.profile?'[data-profile]':'button[data-select]'))
 }
 if(b.matches('#mainnav button,[data-detail],.sn-compare [data-mode],.so-tabs button,.tr-meta [data-tr],.cw-place')){
  const items=[...b.parentNode.querySelectorAll(b.matches('[data-detail]')?'[data-detail]':'button:not([hidden])')]
  return moveInGroup(e,items)
 }
 if(b.id==='matchQuery'&&['ArrowDown','Enter'].includes(e.key)){
  const target=$('gameList').querySelector('.game:not([hidden])')
  if(!target)return
  e.preventDefault()
  return focusControl(e.key==='Enter'?chooseGame(target):target)
 }
 if(!b.matches('.game'))return
 const items=[...$('gameList').querySelectorAll('.game:not([hidden])')]
 const i=items.indexOf(b)
 const next=({ArrowUp:items[i-1],ArrowLeft:items[i-1],ArrowDown:items[i+1],ArrowRight:items[i+1],
  Home:items[0],End:items.at(-1)})[e.key]
 if(!(next instanceof HTMLButtonElement))return
 e.preventDefault()
 focusControl(chooseGame(next))
})
document.addEventListener('change',e=>{
 const id=e.target.id
 if(page==='season' && e.target.closest('#page'))return Season.change(e.target)
 if(page==='training'&&id.startsWith('tr'))return Training.change(e.target)
 if(['league','venue','limit'].includes(id)){
  Rematch.close(false)
  filters[id]=id==='limit'?Number(e.target.value):e.target.value
  if(id==='league' && !games.some(g=>g.competition===filters.league))filters.league=''
  changeRange()
  focusControl($(id))
 }
 if(id==='observation')updateLive(A.connection(statusData,offline))
 if(id==='group'){group=e.target.value;playerTable()}
})
document.addEventListener('input',e=>{
 if(e.target.id==='matchQuery'){
  matchQuery=e.target.value
  updateSelection()
  if(matchQuery){$('gameList').scrollTop=0;$('gameList').scrollLeft=0}
  else revealSelection()
  return
 }
 if(page==='training'&&['trQuery','trNote','trDate'].includes(e.target.id))return Training.change(e.target)
 if(e.target.id==='query'){
  query=e.target.value
  filterPlayers()
  $('table').scrollTop=0
 }
})
document.addEventListener('compositionstart',e=>{if(['query','matchQuery'].includes(e.target.id))composing=true})
document.addEventListener('compositionend',e=>{
 if(!['query','matchQuery'].includes(e.target.id))return
 composing=false
 if(e.target.id==='query')query=e.target.value
 else matchQuery=e.target.value
 if(deferred){
  const snapshot=deferred
  deferred=null
  receive(snapshot)
 }else if(e.target.id==='query')filterPlayers()
 else updateSelection()
})
// Chromium can leave a partly visible header clipped when tabbing horizontally.
document.addEventListener('focusin',e=>{
 if(!e.target.matches('[data-sort]'))return
 const box=$('table'), bounds=box.getBoundingClientRect()
 const first=box.querySelector('th')
 const left=bounds.left+(!first.contains(e.target)?first.offsetWidth:0)
 const right=bounds.left+box.clientWidth
 const rect=e.target.getBoundingClientRect()
 if(rect.left<left)box.scrollLeft+=Math.floor(rect.left-left)-3
 else if(rect.right>right)box.scrollLeft+=Math.ceil(rect.right-right)+3
})
document.addEventListener('scroll',e=>{
 if(e.target.id==='table')write($('moreColumns'),e.target.scrollLeft?'← 기록 보기':'다른 열 보기 →')
},true)
smallTable.addEventListener('change',()=>{
 if(page!=='players')return
 const active=currentControl()
 const top=$('table').scrollTop
 playerTable()
 $('table').scrollTop=top
 if(active)focusControl(document.querySelector(active))
})
window.chrome?.webview?.addEventListener('message',e=>receive(e.data))
setInterval(()=>{if(!offline)status()},2000)
