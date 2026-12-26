'use strict'

// This view has no publication path. Only the current native snapshot can link
// to posts, including when the season screen displays an older file.
const Community=(()=>{
 let data=null,origin=null,media=null,cached=null
 const current=()=>!offline&&!seasonOrigin?.live&&save?.imported_unix_ms===data?.revision?data:null
 const link=(q,text)=>`<button class="cm-link" data-community="${esc(q.event)}" ${q.id?`data-line="${q.id}"`:''}>${esc(text)} →</button>`
 function matchBody(f){
  if(!f)return ''
  const them=f.sides[1-f.us],key=`${f.date}-m-${f.id}-${them.id}-${f.sides[f.us].score}-${them.score}`
  const entry=current()?.events?.[key]
  if(entry?.fixture!==f.id)return ''
  return `<div class="cm-match">${link({event:key},entry.topic||'양 팀 팬석')}<small>${esc(entry.fact||'구단 SNS')}</small></div>`
 }
 const match=f=>`<div id="cm-match">${matchBody(f)}</div>`
 function playerBody(p){
  const a=current()?.players?.[p?.uid]
  if(!a||a.name!==p.name||!a.games?.length)return ''
  const total=g=>g.counts.reduce((sum,n)=>sum+n,0)
  const trend=g=>`<span class="cm-bar" aria-hidden="true">${g.counts.map(n=>`<i style="flex-grow:${n}"></i>`).join('')}</span>`
  const tags=[['가장 자주 지지',a.support],['가장 자주 비판',a.critical]].map(([title,item])=>
    item?.[2]?link(item[2],`${title} · @${item[0]} ${item[1]}회`):'').join('')
  const groups=[...new Set(a.games.map(g=>g.subject))]
  const rows=groups.map(subject=>{
   const games=a.games.filter(g=>g.subject===subject),chart=games.filter(g=>total(g)>=5).length>=3
   return `<h4>${esc(subject)}</h4>${games.map(g=>`<details><summary>${fmtDate(g.date)} · ${esc(g.summary)}
    ${chart&&total(g)>=5?trend(g):''}<small>${g.counts.join(' / ')} · ${total(g)}명</small></summary>
    <p>${esc(g.quote.name)}　${esc(g.quote.text)}</p>${link(g.quote,'당시 대화')}</details>`).join('')}`
  }).join('')
  return `<section class="cm-player"><h3>팬 여론</h3><small>우리 팬의 글 · 지지 / 유보 / 비판</small>
    ${tags}${a.alias?link(a.alias.quote,`‘${a.alias.name}’ 첫 관측`):''}${a.previous?link(a.previous,`반전 전 · ${fmtDate(a.previous.date)}`):''}${a.turn?link(a.turn,`여론 반전 · ${fmtDate(a.turn.date)}`):''}
    ${rows}</section>`
 }
 function player(root,p){
  root.insertAdjacentHTML('beforeend',`<div id="cm-player">${playerBody(p)}</div>`)
 }
 function receive(v){
  if(!v||v.revision!==(seasonOrigin?.live?.save||save)?.imported_unix_ms)return
  data=v
  for(const [id,render] of [['cm-match',()=>matchBody(view.fixture)],['cm-player',()=>playerBody(selectedRow?.p)]]){
   const node=$(id)
   if(node&&node.innerHTML!==render())node.innerHTML=render()
  }
 }
 function awards(embed){
  const years={...current()?.awards}
  if(current())for(const year of Object.keys(save?.terraces?.awards||{}))years[year]??=[]
  const rows=Object.entries(years).reverse()
  if(!rows.length)return ''
  return `<details class="cm-awards"><summary>팬 연말 시상식 · ${esc(rows[0][0])} 시즌</summary>${rows.map(([y,items])=>{
   const old=save?.terraces?.awards?.[y]
   return `<h3>${y}/${String(+y+1).slice(-2)} 시즌</h3>${Stands.award(save,y)}${items.filter(x=>!old?.lines?.some(l=>l.text===x.quote.text&&l.handle===x.quote.author)).map(x=>`<b>${esc(x.title)}</b>${embed(x.quote)}`).join('')}`
  }).join('')}</details>`
 }
 function disputes(f){
  const pairs=Object.entries(current()?.disputes?.[f.handle]||{}).sort((a,b)=>b[1]-a[1])
  return pairs.length?`<div>자주 맞서는 상대 ${pairs.map(([h,n])=>`<button data-so-author="${esc(h)}">@${esc(h)} · ${n}경기</button>`).join(' ')}</div>`:''
 }
 function back(){
  return origin?.revision===save?.imported_unix_ms&&origin?`<button class="so-back cm-return" data-cm-return>← ${origin.page==='match'?'경기 분석':'선수 정보'}${origin.page==='match'?'으로':'로'} 돌아가기</button>`:''
 }
 document.addEventListener('click',e=>{
  const b=e.target.closest('[data-community],[data-cm-return]')
  if(!b||!current())return
  if(b.hasAttribute('data-cm-return')&&origin){
   const old=origin
   origin=null
   if(old.page==='match')backToMatch()
   else{
    ;({focusPlayer,query,group,order,ascending,rosterContext}=old)
    navigate('players')
   }
   const target=$('page').querySelector(`[data-community="${CSS.escape(old.event)}"]${old.line?`[data-line="${old.line}"]`:''}`)
   if(target?.closest('details'))target.closest('details').open=true
   target?.focus({preventScroll:true})
   const panel=$(old.page==='match'?'detail':'player')
   if(panel)panel.scrollTop=old.scroll
   window.scrollTo(0,old.top)
   return
  }
  if(page!=='match'&&page!=='players')return
  origin={page,focusPlayer,query,group,order,ascending,rosterContext,revision:data.revision,event:b.dataset.community,line:b.dataset.line,
    scroll:$(page==='match'?'detail':'player')?.scrollTop||0,top:window.scrollY}
  Social.visit(origin.event,Number(origin.line)||null)
 })
 function canvas(t){
  const card=t.edition.community,topic=card.topics[0],e=t.event
  if(!card.meme)return ''
  const quoted=t.local.posts.find(p=>p.quote&&p.quote.event.includes('-v-'))?.quote||t.local.posts.find(p=>p.quote)?.quote
  const rows=card.meme==='compare'&&topic?.before?[topic.title,topic.before,topic.fact]:
    card.meme==='poll'&&quoted&&card.prediction?[`@${quoted.author}의 예측`,quoted.text,card.prediction]:null
  const author=card.meme==='poll'?quoted?.author:t.local.posts[card.primary]?.author
  if(!rows||!author)return ''
  media={rows,author,topic,e,key:JSON.stringify([save.imported_unix_ms,e.key,card.meme,quoted?.id,rows,author])}
  return `<canvas id="cm-meme" width="1080" height="368" role="img" aria-label="${esc(rows.join(' · '))}">${esc(rows.join(' · '))}</canvas>`
 }
 function draw(){
  const el=$('cm-meme')
  if(!el||!media)return
  const {rows,author,topic,e,key}=media
  const face=topic?.uid&&Faces.cutout(topic),logo=logos.clubs?.[e.logo]
  // Keep one canvas per displayed scene. A late pack refresh changes
  // the source references and causes the same card to be redrawn.
  if(cached?.key===key&&cached.face===face&&cached.logo===logo){
   if(cached.node!==el)el.replaceWith(cached.node)
   return
  }
  const ctx=el.getContext('2d')
  if(!ctx)return
  const entry={node:el,key,face,logo}
  cached=entry
  ctx.fillStyle='#102c48';ctx.fillRect(0,0,1080,368)
  ctx.fillStyle='#123c58';ctx.beginPath();ctx.arc(1000,285,239,0,Math.PI*2);ctx.fill()
  const text=(str,size,y,color)=>{
   ctx.fillStyle=color;ctx.font=`700 ${size}px "Malgun Gothic", sans-serif`
   ctx.fillText(str,46,y,800)
  }
  text(`@${author}   /   ${e.game.opponent}전   ·   ${e.date}`,24,56,'#88e4ce')
  text(rows[0],49,137,'#fff')
  text(rows[1],31,217,'#cadaee')
  text(rows[2],36,303,'#ffda85')
  function picture(src,x,y,size){
   if(!src)return
   const img=new Image()
   img.onload=()=>{if(cached===entry)ctx.drawImage(img,x,y,size,size)}
   img.src='data:image/png;base64,'+src
  }
  if(face)picture(face,842,128,238)
  picture(logo,face?937:880,face?28:103,face?76:150)
 }
 return {receive,match,player,back,disputes,awards,canvas,draw,clear:()=>{origin=null;media=null;cached=null}}
})()
