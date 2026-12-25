'use strict'

// The native host owns the source, preview and destination. Only a one-use
// preview ticket and a choice from the offered percentages go back.
const Youth=(()=>{
 const el=id=>document.getElementById('youth'+id)
 const dialog=el('Dialog'),options=el('Options'),select=el('Rate')
 const close=el('Close'),copy=el('Copy'),retry=el('Retry'),status=el('Status')
 let preview,ticket,busy=''
 function render(){
  const choice=preview.options[select.selectedIndex]
  el('Count').textContent=choice.changed+'개 국가·지역 변경'
  const rows=el('Rows')
  rows.replaceChildren(...preview.nations.map((country,i)=>{
   const tr=document.createElement('tr')
   for(const value of [country.name,country.before,choice.after[i]]){
    tr.insertCell().textContent=value
   }
   return tr
  }))
  copy.textContent=choice.percent+'% 낮춘 사본 만들기'
 }
 function send(request){
  busy=request.youth
  status.textContent=busy==='preview'?'최신 로컬 저장본에서 국가별 평점을 확인하고 있습니다.':'사본을 만들고 다시 읽어 확인하고 있습니다. 창을 닫지 마세요.'
  retry.hidden=true
  close.disabled=busy==='copy'
  copy.disabled=select.disabled=true
  try{window.chrome.webview.postMessage(request)}
  catch{receive({error:'앱과 연결할 수 없습니다.'})}
 }
 function start(){
  if(busy)return
  preview=ticket=null
  el('Source').textContent=''
  options.hidden=copy.hidden=true
  send({youth:'preview'})
 }
 function receive(result){
  if(!busy)return
  busy=''
  close.disabled=false
  if(result.error || result.file){
   options.hidden=copy.hidden=true
   retry.hidden=!result.error
   status.textContent=result.error||('사본을 만들었습니다. FM20의 게임 불러오기에서 games → Companion → '+result.file+' 파일을 선택하세요. 이후 games 폴더에 새 이름으로 저장하면 분석이 갱신됩니다.')
   close.focus()
   return
  }
  preview=result.preview
  ticket=result.ticket
  el('Source').textContent=preview.source+' · '+preview.date+' 저장'
  if(preview.applied){
   status.textContent='유소년 평점이 이미 '+preview.applied+'% 낮아진 저장본입니다. 중복 적용하지 않습니다.'
   return
  }
  select.replaceChildren(...preview.options.map(v=>new Option(v.percent+'%',String(v.percent))))
  select.value='20'
  select.disabled=copy.disabled=false
  render()
  options.hidden=copy.hidden=false
  status.textContent=''
 }
 select.addEventListener('change',render)
 copy.addEventListener('click',()=>{
  if(!busy && ticket && !copy.hidden)send({youth:'copy',ticket,percent:Number(select.value)})
 })
 retry.addEventListener('click',start)
 close.addEventListener('click',()=>dialog.close())
 dialog.addEventListener('cancel',e=>{if(busy==='copy')e.preventDefault()})
 return {open(){start();dialog.showModal()},receive}
})()
