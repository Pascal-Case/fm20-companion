'use strict'

// One short-lived player belongs to the selected, completed match.
const GoalReplay=(()=>{
 const icon=d=>`<svg width="18" height="18" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path d="${d}"/></svg>`
 const play=icon('M5 3 17 10 5 17Z')
 const pause=icon('M4 4h4v12H4zm8 0h4v12h-4z')
 const closeIcon='<svg width="18" height="18" viewBox="0 0 20 20" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="m4 4 12 12M16 4 4 16"/></svg>'
 const trigger=`<button id="playGoals">${play}득점 재생</button>`
 const reduced=matchMedia('(prefers-reduced-motion:reduce)')
 let dispose=null

 // Pin the four edges. Project the pocket towards the scoring end and let
 // a smaller transverse wave travel out through the connected strands.
 function strike(field,digit,side,comeback,reverse){
  const box=field.getBoundingClientRect(),hit=digit.getBoundingClientRect()
  const w=box.width,h=box.height
  if(!w || !h)return
  const cx=hit.left+hit.width/2-box.left, cy=hit.top+hit.height/2-box.top
  const dir=side===0?-1:1,reach=side===0?cx:w-cx
  const size=Math.max(12,Math.min(20,h/6))
  const cols=Math.ceil(w/size),rows=Math.ceil(h/size)
  const mesh=Array.from({length:rows+1},(_,j)=>Array.from({length:cols+1},(_,i)=>{
   const x=i*w/cols,y=j*h/rows,dx=x-cx,dy=y-cy
   const pin=Math.sin(Math.PI*j/rows)*Math.min(1,i/3,(cols-i)/3)
   const depth=Math.exp(-((dx/(h*1.22))**2+(dy/h)**2))*pin
   return {x,y,dx,dy,pin,depth,distance:Math.hypot(dx,dy*1.6)/reach}
  }))
  field.insertAdjacentHTML('afterbegin',`<svg class="goal-net c${side}" aria-hidden="true" fill="none">
    <defs><radialGradient id="netWave" gradientUnits="userSpaceOnUse" cx="${cx}" cy="${cy}">
     <stop stop-color="currentColor" stop-opacity=".78"/>
     <stop offset=".62" stop-color="currentColor" stop-opacity=".33"/>
     <stop offset=".84" stop-color="currentColor" stop-opacity=".85"/>
     <stop offset="1" stop-color="currentColor" stop-opacity="0"/>
    </radialGradient></defs>
    <path stroke="url(#netWave)" stroke-width="1.35"/>
   </svg>`)
  const svg=field.firstElementChild,path=svg.querySelector('path'),wave=svg.querySelector('radialGradient')
  const duration=reverse?410:620
  let request
  function clear(){
   cancelAnimationFrame(request)
   svg.remove()
   digit.style.removeProperty('transform')
  }
  const start=performance.now()
  function draw(now){
   const t=Math.max(0,(now-start)/duration)
   if(t>=1){clear();return}
   // Maximum tension at 120 ms, followed by a damped return.
   const progress=reverse?1-t:t
   const release=Math.max(0,progress-.19)
   const force=Math.sin(Math.min(1,progress/.19)*Math.PI/2)*Math.exp(-release*4.8)*Math.cos(release*9)
   const travel=.14+progress*1.18
   const tension=force*(comeback?1.32:1)
   const points=mesh.map(row=>row.map(({x,y,dx,dy,pin,depth,distance})=>{
    const ripple=pin*Math.exp(-(((distance-travel)/.17)**2))*(1-progress)
    const px=x+(h*.43*dir-dx*.39)*tension*depth+dir*h*.09*ripple
    const py=y-dy*(depth*tension*.82+ripple*.54)
    return px.toFixed(1)+' '+py.toFixed(1)
   }))
   let lines=''
   for(const row of points)lines+='M'+row.join('L')
   for(let i=0;i<=cols;i++)lines+='M'+points.map(row=>row[i]).join('L')
   path.setAttribute('d',lines)
   wave.setAttribute('cx',String(cx+dir*reach*travel*.34))
   wave.setAttribute('r',String(reach*travel*.96))
   svg.style.opacity=String(Math.sin(Math.PI*t)**.55*(comeback ? .91 : .76))
   const kick=reverse?-1:1
   digit.style.transform=`translateX(${dir*tension*kick*.09}em) scale(${1+kick*tension*.19})`
   request=requestAnimationFrame(draw)
  }
  request=requestAnimationFrame(draw)
  return clear
 }

 function close(restoreFocus){
  if(!dispose)return false
  dispose(restoreFocus)
  dispose=null
  return true
 }

 function start(button,frames){
  if(dispose)return
  const board=button.closest('.board'),field=board.querySelector('.scores')
  const original=field.querySelector('.final'),display=original.cloneNode(true)
  const result=display.querySelector('.result'),digits=result.children
  // Reserve the width of the final digits and the longest caption at every zoom.
  for(const digit of digits)if(digit.textContent.length>1)digit.classList.add('double')
  const captions=['0′ · 경기 시작',...frames.map(f=>f.minute+(f.added?'+'+f.added:'')+'′ · '+f.label)]
  const title=display.querySelector('small')
  title.replaceChildren(...captions.map(text=>{
   const caption=document.createElement('span')
   caption.textContent=text
   return caption
  }))
  const stamp=document.createElement('strong')
  stamp.className='replay-final'
  stamp.textContent='최종 '+result.textContent
  button.replaceWith(stamp)
  original.replaceWith(display)
  board.classList.add('replaying')
  const panel=document.createElement('div')
  panel.className='replay-controls'
  panel.setAttribute('role','group')
  panel.setAttribute('aria-label','득점 재생')
  const count=frames.length
  panel.innerHTML=`
   <div class="replay-transport">
    <button id="goalPrev" title="이전 장면" aria-label="이전 장면">${icon('M3 4h2v12H3zM16 3 6 10l10 7Z')}</button>
    <button id="goalPlay"></button>
    <button id="goalNext" title="다음 장면" aria-label="다음 장면">${icon('M15 4h2v12h-2zM4 3l10 7-10 7Z')}</button>
   </div>
   <div class="replay-who" role="status"><span></span><strong></strong></div>
   <div class="replay-rail">
    <div class="replay-ticks" aria-hidden="true"><i></i>${frames.map(f=>`<i data-side="${f.side}"></i>`).join('')}</div>
    <input aria-label="득점 순서" id="goalSeek" type="range" min="0" max="${count}" step="1" value="0">
   </div>
   <span class="replay-count"></span>
   <button id="goalClose" title="재생 닫기 (Esc)" aria-label="재생 닫기">${closeIcon}</button>`
  board.querySelector('.board-foot').append(panel)
  const find=s=>panel.querySelector(s)
  const toggle=find('#goalPlay'),slider=find('#goalSeek')
  const prev=find('#goalPrev'),next=find('#goalNext')
  const who=find('.replay-who'),ticks=find('.replay-ticks')
  let index=0,timer=null,cancelStrike=null

  function stopMotion(){
   cancelStrike?.()
   cancelStrike=null
  }

  function playing(run){
   clearTimeout(timer)
   timer=null
   const last=index===count
   toggle.hidden=reduced.matches
   if(run && !last && !reduced.matches && !document.hidden){
    timer=setTimeout(()=>show(index+1,true),index===0?420:1300)
   }
   toggle.innerHTML=timer!==null?pause:play
   toggle.title=timer!==null?'일시정지':last?'처음부터 재생':'이어보기'
   toggle.setAttribute('aria-label',toggle.title)
  }

  function show(to,run=false){
   const backwards=to<index,previous=frames[index-1],frame=frames[to-1]
   const impact=backwards?previous:frame
   const scores=frame?.score||[0,0]
   const side=frame?.side
   const team=side===0?'홈':side===1?'원정':''
   const names=frame?frame.goals.map(g=>
    (side===null?(g.side===0?'홈 ':'원정 '):'')+(g.scorer||'선수 미확인')).join(' · '):'킥오프'
   stopMotion()
   for(let i=0;i<2;i++)digits[i].textContent=scores[i]
   result.setAttribute('aria-label',`재생 중 홈 ${scores[0]} 대 원정 ${scores[1]}`)
   title.children[index].classList.remove('current')
   title.children[to].classList.add('current')
   board.dataset.scoring=side??''
   who.firstElementChild.textContent=team
   who.lastElementChild.textContent=names
   who.title=names
   slider.value=to
   slider.setAttribute('aria-valuetext',`${captions[to]} ${team} ${names}, 홈 ${scores[0]} 대 원정 ${scores[1]}`)
   ticks.style.setProperty('--played',100*to/count+'%')
   find('.replay-count').textContent=to+' / '+count
   prev.setAttribute('aria-disabled',String(to===0))
   next.setAttribute('aria-disabled',String(to===count))
   if(to!==index && impact?.side!=null && !reduced.matches && !document.hidden){
    cancelStrike=strike(field,digits[impact.side],impact.side,impact.label==='역전골',backwards)
   }
   index=to
   playing(run)
  }

  function pauseAll(){
   stopMotion()
   if(reduced.matches && document.activeElement===toggle)slider.focus({preventScroll:true})
   playing(false)
  }
  function visibility(){if(document.hidden)pauseAll()}
  slider.onpointerdown=()=>playing(false)
  slider.onkeydown=e=>{if(['ArrowRight','ArrowLeft','ArrowUp','ArrowDown','End','Home'].includes(e.key))playing(false)}
  slider.oninput=()=>show(slider.valueAsNumber)
  prev.onclick=()=>{if(index>0)show(index-1)}
  next.onclick=()=>{if(index<count)show(index+1)}
  toggle.onclick=()=>{
   if(index===count)show(0,true)
   else playing(timer===null)
  }
  find('#goalClose').onclick=()=>close(true)
  document.addEventListener('visibilitychange',visibility)
  reduced.addEventListener('change',pauseAll)
  dispose=restoreFocus=>{
   clearTimeout(timer)
   stopMotion()
   document.removeEventListener('visibilitychange',visibility)
   reduced.removeEventListener('change',pauseAll)
   panel.remove()
   display.replaceWith(original)
   stamp.replaceWith(button)
   board.classList.remove('replaying')
   delete board.dataset.scoring
   if(restoreFocus)button.focus({preventScroll:true})
  }
  show(0,true)
  slider.focus({preventScroll:true})
 }
 return {trigger,start,close}
})()
