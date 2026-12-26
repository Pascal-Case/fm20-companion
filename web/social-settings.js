'use strict'

// This dialog owns its draft. A background feed refresh never replaces its inputs.
const SocialSettings=(()=>{
 let dialog, draft, version, rows, account, section, role, submit
 const groups={general:'활동',feed:'소식과 복귀',people:'계정별 설정',tone:'말투'}
 const roles={fan:'팬',rival:'라이벌',press:'기자',legend:'레전드'}
 const heat=['담백한 논평','가벼운 농담','축구 커뮤니티','강한 비꼼','거친 응원석']
 const samples=['결정력을 더 끌어올려야겠네요.','오늘 골대에 자물쇠 걸렸나요 ㅎㅎ','저 많은 기회를 다 날리네 ㅋㅋ','오늘은 골대 피하는 연습만 했나 봐요.','아 진짜 미치겠네. 그걸 또 놓치냐고 ㅋㅋ']
 const field=(label,control,help='')=>`<label class="sp-row"><span>${label}${help?`<small>${help}</small>`:''}</span>${control}</label>`
 const options=(items,val)=>items.map(([k,label])=>`<option value="${esc(String(k))}" ${String(k)===String(val)?'selected':''}>${esc(label)}</option>`).join('')
 const choices=(key,label,labels,help='')=>field(label,`<select data-pref="${key}">${options(labels.map((l,i)=>[i,l]),draft[key])}</select>`,help)
 const range=(key,label,max,unit='',step=1)=>field(label,`<span class="sp-range"><input data-pref="${key}" min="0" max="${max}" step="${step}" type="range" value="${draft[key]}"><output>${draft[key]}${unit}</output></span>`)
 const toggle=(key,label,help='')=>field(label,`<input type="checkbox" data-pref="${key}" ${draft[key]?'checked':''}>`,help)
 function people(){
  const members=rows.filter(f=>f.role===role)
  const f=members.find(f=>f.handle===account)||members[0]
  account=f.handle
  const p=draft.accounts[account]||{}
  const text=(k,title,placeholder,n)=>field(title,`<input type="text" maxlength="${n}" data-person="${k}" placeholder="${esc(placeholder)}" value="${esc(p[k]||'')}">`)
  const check=(k,label)=>field(label,`<input data-person="${k}" type="checkbox" ${p[k]?'checked':''}>`)
  return `<div class="sp-picker"><select aria-label="계정 종류" data-sp-role>${options(Object.entries(roles).filter(([key])=>rows.some(r=>r.role===key)),role)}</select>
    <select aria-label="설정할 계정" data-sp-account>${options(members.map(x=>[x.handle,(draft.accounts[x.handle]?.off?'[쉬는 중] ':'')+(draft.accounts[x.handle]?.name||x.original||x.name)+' @'+x.handle]),account)}</select></div>
    <p class="sp-note">${role==='legend'?'가상 레전드 · 실제 인물의 발언과 무관합니다. ':''}${esc(f.base_voice||f.voice)}</p>
    ${check('off','새 글에 참여하지 않기')}${check('often','더 자주 등장')}
    ${text('name','표시 이름',f.original||f.name,24)}
    ${field('성격과 말투',`<textarea rows="2" data-person="voice" maxlength="100" placeholder="${esc(f.base_voice||f.voice)}">${esc(p.voice||'')}</textarea>`)}
    ${text('interest','응원하는 선수','선수 이름',45)}${text('topic','관심 주제','유스, 전술, 세트피스 등',45)}
    ${field('개인 맵기',`<select data-person="heat">${options([['','그룹 설정 따르기'],...heat.map((h,i)=>[i,i+' · '+h])],p.heat??'')}</select>`)}
    <button type="button" class="sp-reset" data-sp-reset>이 계정 기본값 복원</button>`
 }
 function content(){
  if(section==='people')return people()
  if(section==='tone')return `${['fan','press','legend'].map(key=>key==='legend'&&!rows.some(f=>f.role==='legend')?'':choices(key+'_heat',roles[key]+' 맵기',heat.map((x,i)=>i+' · '+x))).join('')}
   ${range('spicy','매운 반응 비율',100,'%')}<div class="sp-example"><small>팬 말투 예시 · 골 기회를 놓쳤을 때</small><p>${esc(samples[draft.fan_heat])}</p></div><p class="sp-note">구단 발표는 중립적인 말투를 유지합니다. 개별 계정의 설정이 먼저 적용됩니다.</p>`
  if(section==='feed')return `${Object.entries({matches:'경기',training:'훈련',moves:'선수 이동',lineup:'예상 선발',pressure:'감독 여론',rumours:'이적설',memes:'팬 밈'}).map(([k,v])=>choices(k,v,['끔','주요 사건','보통','자주'])).join('')}
   <h3>여러 경기를 건너뛴 경우</h3>${choices('catchup','복귀 방식',['경기별 반응','주요 경기만 자세히','기간 요약'])}
   ${toggle('catchup_ai','누락 기간 AI 반응','이전에 공개한 투표와 공약은 로컬에서 판정합니다.')}`
  return `${range('active','활동 팬 상한',160,'명')}${range('people','소식당 팬 상한',30,'명')}${range('depth','답글 깊이',5,'단계')}
    ${range('rivals','라이벌 비중',50,'%')}${range('arguments','팬 간 설전',100,'%')}${range('recall','과거 발언 회상',100,'%')}
    ${rows.some(f=>f.role==='legend')?choices('legends','첼시 레전드',['끔','큰 경기만','경기마다'],'가상 해설 계정 20명 중 상황에 맞춰 출연'):''}
    ${toggle('second','주요 경기 AI 인용 대화','첫 AI 글을 보고 다시 답합니다. 경기당 유료 요청이 최대 1회 추가됩니다.')}`
 }
 function paint(){
  dialog.querySelector('.sp-nav').innerHTML=Object.entries(groups).map(([key,label])=>`<button type="button" data-sp-tab="${key}" aria-pressed="${key===section}">${label}</button>`).join('')
  const body=dialog.querySelector('.sp-body')
  body.innerHTML=content()
  body.scrollTop=0
 }
 function close(){
  const node=dialog
  if(!node)return
  dialog=null;submit=null
  node.close()
  node.remove()
 }
 function open(model,save,accountId){
  if(dialog)return
  draft=structuredClone(model.settings);version=model.version;rows=model.fans;submit=save
  account=accountId;role=rows.find(f=>f.handle===account)?.role||'fan';section=account?'people':'general'
  dialog=document.createElement('dialog')
  dialog.className='sp-dialog'
  dialog.setAttribute('aria-labelledby','sp-title')
  dialog.innerHTML=`<form><header><h2 id="sp-title">SNS 설정</h2><button type="button" aria-label="닫기" data-sp-close>×</button></header>
    <div class="sp-nav" role="group" aria-label="SNS 설정 분류"></div><fieldset class="sp-body"></fieldset>
    <footer><small role="status">이 경력의 새 글부터 적용됩니다. AI 사용 시 참여 계정의 성격과 관심사가 전송됩니다.</small>
    <button type="button" data-sp-close>취소</button><button class="sp-save" type="submit">저장</button></footer></form>`
  document.body.append(dialog)
  paint()
  dialog.addEventListener('close',e=>{if(dialog===e.target)close()},{once:true})
  dialog.addEventListener('click',e=>{
   const d=e.target.dataset
   if(d.spClose!=null)return close()
   if(d.spTab){section=d.spTab;paint();dialog.querySelector('[aria-pressed=true]').focus()}
   if(d.spReset!=null){delete draft.accounts[account];paint()}
  })
  dialog.addEventListener('input',e=>{
   const t=e.target,k=t.dataset.pref,p=t.dataset.person
   if(k){
    draft[k]=t.type==='checkbox'?t.checked:+t.value
    if(t.type==='range'){const o=t.nextElementSibling;o.textContent=t.value+o.textContent.replace(/^\d+/,'')}
    if(k==='fan_heat')dialog.querySelector('.sp-example p').textContent=samples[draft.fan_heat]
   }
   if(p){
    const obj=draft.accounts[account]??={}
    obj[p]=t.type==='checkbox'?t.checked:p==='heat'?t.value===''?null:+t.value:t.value
   }
  })
  dialog.addEventListener('change',e=>{
   const t=e.target
   if(t.dataset.spRole!=null){role=t.value;account='';paint();dialog.querySelector('[data-sp-role]').focus()}
   if(t.dataset.spAccount!=null){account=t.value;paint();dialog.querySelector('[data-sp-account]').focus()}
  })
  dialog.querySelector('form').onsubmit=e=>{
   e.preventDefault()
   if(!dialog.querySelector('.sp-save').disabled)submit(version,draft)
  }
  dialog.showModal()
 }
 function state(message,busy=false){
  if(!dialog)return
  dialog.querySelector('[role=status]').textContent=message
  dialog.querySelector('.sp-save').disabled=busy
  dialog.querySelector('fieldset').disabled=busy
  dialog.querySelectorAll('.sp-nav button').forEach(b=>b.disabled=busy)
 }
 return {open,state,close}
})()
