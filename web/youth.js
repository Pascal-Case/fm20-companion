'use strict'

// The host owns the save path and validates the proposal against a one-use preview.
// A null percentage starts from the saved values, including any individual changes.
const Youth=(()=>{
 const el=id=>document.getElementById('youth'+id)
 const dialog=el('Dialog'),options=el('Options'),rate=el('Rate'),apply=el('Apply')
 const close=el('Close'),copy=el('Copy'),retry=el('Retry'),status=el('Status')
 const reset=el('Reset'),undo=el('Undo'),search=el('Search'),changed=el('Changed')
 let preview,ticket,busy='',percent=null,rows=[],stagedRate=''
 const bulk=r=>percent===null?r.before:Math.max(1,Math.floor((r.base*(100-percent)+50)/100))
 function filter(){
  const query=search.value.trim().toLowerCase()
  let visible=0
  for(const row of rows){
   row.tr.hidden=(!row.match.includes(query))||(changed.checked&&!row.dirty)
   if(!row.tr.hidden)visible++
  }
  el('Empty').hidden=visible>0
  el('Empty').textContent=query?'검색 결과가 없습니다.':'변경된 평점이 없습니다.'
 }
 function update(){
  let count=0,invalid=0
  for(const row of rows){
   const {country,field,tr,diff,restore}=row
   if(!field)continue
   const value=field.valueAsNumber
   const bad=!Number.isInteger(value)||value<1||value>200
   const delta=value-country.before
   row.dirty=bad||delta!==0
   if(bad)invalid++
   else if(row.dirty)count++
   const text=bad?'오류':delta>0?'+'+delta:delta<0?'−'+Math.abs(delta):'—'
   if(diff.textContent!==text)diff.textContent=text
   tr.classList.toggle('youth-dirty',row.dirty)
   field.setAttribute('aria-invalid',String(bad))
   restore.disabled=value===country.base
  }
  const pending=rate.value!==stagedRate||rate.validity.badInput
  apply.disabled=!preview.editable||rate.value===''||!rate.validity.valid
  undo.disabled=!(count||invalid||pending)
  copy.disabled=!!(busy||!preview.editable||!count||invalid||pending)
  el('Count').textContent=invalid?invalid+'곳 입력 오류':count+'곳 변경'
  status.textContent=!preview.editable?'기본 평점이 0인 국가 구성이 달라 조회만 가능합니다.':
   invalid?'사본 평점은 1~200 사이의 정수로 입력하세요.':
   pending?(apply.disabled?'하향률은 0~50% 사이의 정수로 입력하세요.':'전체 일괄 조정을 누르면 모든 국가의 개별 입력을 대체합니다.'):''
  filter()
 }
 function makeRow(country){
  const tr=document.createElement('tr')
  const {uid,name,base,before}=country
  const alias=name==='대한민국'?' 한국':''
  const row={country,tr,match:(name+' '+uid+alias).toLowerCase(),dirty:false}
  for(const value of [name,base,before])tr.insertCell().textContent=value
  const cell=tr.insertCell()
  row.diff=tr.insertCell()
  const actions=tr.insertCell()
  if(!preview.editable||!base){
   cell.textContent=before
   row.diff.textContent='—'
   actions.textContent='고정'
   tr.className='youth-locked'
   return row
  }
  const field=row.field=document.createElement('input')
  Object.assign(field,{type:'number',min:1,max:200,step:1,value:before,inputMode:'numeric'})
  field.setAttribute('aria-label',name+' 사본 평점')
  field.addEventListener('input',update)
  cell.append(field)
  const restore=row.restore=document.createElement('button')
  restore.textContent='기본값'
  restore.setAttribute('aria-label',name+' 기본값 복원')
  restore.addEventListener('click',()=>{
   field.value=base
   update()
  })
  actions.append(restore)
  return row
 }
 function stage(pct){
  percent=pct
  stagedRate=String(pct??preview.applied??'')
  rate.value=stagedRate
  for(const {country,field} of rows)if(field)field.value=bulk(country)
  update()
 }
 function send(request){
  busy=request.youth
  status.textContent=busy==='preview'?'최신 로컬 저장본의 국가별 평점을 확인하고 있습니다.':'사본을 만들고 다시 읽어 확인하고 있습니다. 창을 닫지 마세요.'
  retry.hidden=true
  options.inert=true
  close.disabled=busy==='copy'
  copy.disabled=undo.disabled=true
  try{window.chrome.webview.postMessage(request)}
  catch{receive({error:'앱과 연결할 수 없습니다.'})}
 }
 function start(){
  if(busy)return
  preview=ticket=null
  el('Source').textContent=el('Applied').textContent=''
  options.hidden=copy.hidden=undo.hidden=true
  send({youth:'preview'})
 }
 function receive(result){
  if(!busy)return
  busy=''
  close.disabled=options.inert=false
  if(result.error || result.file){
   options.hidden=copy.hidden=undo.hidden=true
   retry.hidden=!result.error
   status.textContent=result.error||('사본을 만들었습니다. FM20의 게임 불러오기에서 games → Companion → '+result.file+' 파일을 선택하세요. 이후 games 폴더에 새 이름으로 저장하면 분석이 갱신됩니다.')
   close.focus()
   return
  }
  preview=result.preview
  ticket=result.ticket
  el('Source').textContent=preview.source+' · '+preview.date+' 저장'
  el('Applied').textContent='현재 '+(preview.applied==null?'개별 설정':preview.applied===0?'기본값':preview.applied+'% 하향')
  el('Hint').textContent='일괄 조정은 검색과 관계없이 기본값에서 0~50% 낮춥니다. 사본 평점은 1~200점으로 직접 수정할 수 있습니다.'
  rate.disabled=reset.disabled=!preview.editable
  search.value=''
  changed.checked=false
  rows=preview.nations.concat(preview.locked).map(makeRow)
  el('Rows').replaceChildren(...rows.map(r=>r.tr))
  options.hidden=false
  copy.hidden=undo.hidden=!preview.editable
  stage(null)
  el('Rows').closest('.youth-list').scrollTop=0
 }
 rate.addEventListener('input',update)
 rate.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();apply.click()}})
 apply.addEventListener('click',()=>stage(rate.valueAsNumber))
 reset.addEventListener('click',()=>stage(0))
 undo.addEventListener('click',()=>{changed.checked=false;stage(null)})
 search.addEventListener('input',filter)
 changed.addEventListener('change',filter)
 copy.addEventListener('click',()=>{
  if(busy||!ticket||copy.hidden||copy.disabled)return
  const edits=rows.filter(({country,field})=>field&&field.valueAsNumber!==bulk(country))
   .map(({country,field})=>({uid:country.uid,rating:field.valueAsNumber}))
  send({youth:'copy',ticket,percent,edits})
 })
 retry.addEventListener('click',start)
 close.addEventListener('click',()=>dialog.close())
 dialog.addEventListener('cancel',e=>{if(busy==='copy')e.preventDefault()})
 return {open(){start();dialog.showModal()},receive}
})()
