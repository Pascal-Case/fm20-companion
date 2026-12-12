'use strict'

// Only the native window receives the full Windows font catalog. A portable
// report checks a short list of local families and stores its own preference.
const FontPicker=(()=>{
 const el=id=>document.getElementById(id)
 const dialog=el('fontDialog'),button=el('fontButton'),list=el('fontList')
 const input=el('fontSearch'),apply=el('fontApply'),notice=el('fontNotice')
 const host=window.chrome?.webview
 const preference='fm20-companion.font'
 const groups=[
  ['Noto Sans KR','Pretendard','Noto Sans CJK KR Regular','본고딕'],
  ['맑은 고딕','Malgun Gothic','나눔고딕','NanumGothic'],
  ['KoPub돋움체 Medium','나눔고딕','NanumGothic','돋움','Dotum'],
  ['Noto Serif KR','KoPub바탕체 Medium','나눔명조','NanumMyeongjo','바탕','Batang']
 ]
 const display=name=>name||'기본 글꼴'
 // A localized Windows display name can be a full face name instead of
 // a CSS family. Prefer the family for native weights and fall back to
 // local() for such faces. No font data leaves the machine.
 const faces=new Map()
 function family(name){
  const quoted=JSON.stringify(name)
  if(!faces.has(name)){
   const alias='FM20 Local '+faces.size
   const face=new FontFace(alias,`local(${quoted})`,{display:'swap'})
   document.fonts.add(face)
   faces.set(name,alias)
  }
  return quoted+', '+JSON.stringify(faces.get(name))
 }
 const fold=MatchAnalysis.fold
 let names=[],recommended=[],saved='',picked='',pending=null,timeout
 function commit(name){
  const style=document.documentElement.style
  if(name)style.setProperty('--chosen-font',family(name))
  else style.removeProperty('--chosen-font')
  saved=name
  button.title='글꼴 설정 · '+display(name)
 }
 function initialize(options,name){
  const all=new Set(options)
  recommended=['']
  for(const group of groups){
   const best=group.find(n=>all.has(n)&&!recommended.includes(n))
   if(best)recommended.push(best)
  }
  const collator=new Intl.Collator('ko',{numeric:true})
  names=[...recommended,...[...all].filter(n=>n&&!recommended.includes(n)).sort(collator.compare)]
  commit(names.includes(name)?name:'')
  button.disabled=false
 }
 function preview(name){
  picked=name
  el('fontPreview').style.fontFamily=name?family(name)+', var(--system-font)':'var(--system-font)'
  el('fontName').textContent=display(name)
  notice.hidden=true
 }
 function render(){
  const q=fold(input.value)
  const visible=names.filter(name=>fold(display(name)).includes(q))
  el('fontCount').textContent=visible.length+'개'
  apply.disabled=!visible.length
  list.replaceChildren()
  if(!visible.length){
   const message=document.createElement('p')
   message.textContent='일치하는 글꼴이 없습니다.'
   list.append(message)
   return
  }
  if(!visible.includes(picked))preview(visible[0])
  const rows=document.createDocumentFragment()
  for(const name of visible){
   const label=document.createElement('label')
   const radio=document.createElement('input')
   radio.type='radio'
   radio.name='fontChoice'
   radio.value=name
   radio.checked=name===picked
   const text=document.createElement('span')
   text.textContent=display(name)
   label.append(radio,text)
   if(name && recommended.includes(name)){
    const tag=document.createElement('small')
    tag.textContent='추천'
    label.append(tag)
   }
   rows.append(label)
  }
  list.append(rows)
  list.scrollTop=0
  const checked=list.querySelector(':checked')
  if(checked && checked.parentElement.offsetTop>=list.clientHeight)
   list.scrollTop=checked.parentElement.offsetTop-(list.clientHeight-checked.parentElement.offsetHeight)/2
 }
 function saving(name){
  pending=name
  clearTimeout(timeout)
  for(const node of dialog.querySelectorAll('input, button'))node.disabled=name!==null
 }
 function finish(ok){
  const name=pending
  saving(null)
  if(ok){
   commit(name)
   dialog.close()
  }else{
   notice.textContent='글꼴 설정을 저장하지 못했습니다. 다시 시도해 주세요.'
   notice.hidden=false
   apply.focus()
  }
 }
 function save(){
  if(pending!==null||apply.disabled)return
  if(picked===saved){dialog.close();return}
  if(host){
   saving(picked)
   timeout=setTimeout(()=>finish(false),4000)
   try{host.postMessage({font_family:picked})}catch{finish(false)}
  }else{
   commit(picked)
   try{localStorage.setItem(preference,picked)}catch{
    button.title+=' · 이 창에서만 유지'
   }
   dialog.close()
  }
 }
 function receive(v){
  if(Array.isArray(v.font_options))initialize(v.font_options,v.font_family)
  else if(pending!==null && pending===v.font_family)finish(v.font_saved===true)
 }
 button.addEventListener('click',()=>{
  input.value=''
  preview(saved)
  dialog.showModal()
  render()
  input.focus()
 })
 el('fontReset').addEventListener('click',()=>{
  input.value=''
  preview('')
  render()
  input.focus()
 })
 for(const id of ['fontClose','fontCancel'])el(id).addEventListener('click',()=>dialog.close())
 dialog.addEventListener('cancel',e=>{if(pending!==null)e.preventDefault()})
 dialog.addEventListener('close',()=>button.focus({preventScroll:true}))
 input.addEventListener('input',render)
 list.addEventListener('change',e=>preview(e.target.value))
 dialog.addEventListener('keydown',e=>{
  if(e.isComposing||pending!==null)return
  if(e.key==='ArrowDown' && e.target===input){
   e.preventDefault()
   list.querySelector(':checked')?.focus()
  }else if(e.key==='Enter' && e.target.tagName==='INPUT'){
   e.preventDefault()
   save()
  }
 })
 apply.addEventListener('click',save)
 async function portable(){
  let selected=''
  try{selected=localStorage.getItem(preference)||''}catch{}
  const choices=[...new Set([...groups.flat(),'Segoe UI','Arial','Consolas','Times New Roman'])]
  const local=await Promise.all(choices.map(async name=>{
   try{
    await new FontFace('LocalSample',`local(${JSON.stringify(name)})`).load()
    return name
   }catch{return null}
  }))
  initialize(local.filter(Boolean),selected)
 }
 if(!host)portable()
 return {receive}
})()
