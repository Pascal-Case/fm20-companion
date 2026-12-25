'use strict'
const fs=require('node:fs')
const path=require('node:path')
const {DatabaseSync}=require('node:sqlite')
const {sha,json,check,atomic,png,graphics,openStore}=require('./storage.cjs')
const {seasonOf,sponsorOf,deal}=require('./season.js')
const {render,kinds}=require('./render.cjs')

function activeSave(data,fm,scope){
 const file=path.join(data,'save_squad.json'),stamp=fs.statSync(file).mtimeMs
 const s=json(file),day=s.management?.as_of,year=seasonOf(day)
 const match=s.history?.matches?.[0]
 check(s.club_id===542&&s.history?.team_id===542&&match?.sides[match.us]?.club_uid===deal.club,'첼시 경력 확인 대기')
 check(new Date(Date.UTC(s.year,0,s.day_code)).toISOString().slice(0,10)===day,'저장 날짜 불일치')
 check(/^[^\\/:]+\.fm$/i.test(s.source),'저장 파일 경로 확인 필요')
 const source=path.join(fm,'games',s.source)
 function validate(){
  const stat=fs.statSync(source)
  check(stat.size===s.source_size&&Math.trunc(stat.mtimeMs)===s.file_modified_unix_ms&&
   fs.statSync(file).mtimeMs===stamp,'새 저장 분석 대기')
 }
 validate()
 const db=new DatabaseSync(path.join(data,'terraces.sqlite3'),{readOnly:true})
 try{
  const row=db.prepare('SELECT b.scope FROM career_saves v JOIN career_branches b ON b.id=v.branch '+
   'WHERE v.source=? AND v.stamp=? AND v.size=? AND v.day=? ORDER BY v.id DESC LIMIT 1')
   .get(s.source,s.file_modified_unix_ms,s.source_size,day)
  check(scope&&row?.scope===scope,'등록된 첼시 경력의 저장본 대기')
 }finally{db.close()}
 return {year,day,players:s.players,stamp:s.file_modified_unix_ms,validate}
}

const faceKey=id=>'faces/001Chelsea/profiles/'+id+'.png'
function lineup(players,faces){
 const result=[],seen=new Set()
 for(const row of faces){
  const matches=players.filter(p=>p.uid===row.uid)
  if(!matches.length)continue
  const [p]=matches
  check(matches.length===1&&p.name===row.name&&(!row.birthYear||
   (p.birth_year===row.birthYear&&p.birth_day===row.birthDay)),'선수 매핑 변경 확인 필요')
  check(/^[1-9]\d{0,9}$/.test(row.id)&&!seen.has(row.id)&&!seen.has(row.uid),'중복 선수 매핑')
  seen.add(row.id);seen.add(row.uid)
  if(['first_team','other_squad_candidate','future_link_candidate'].includes(p.identity?.relation))result.push(row.id)
 }
 return result.sort()
}

function verifyConfig(fm,targets,ids){
 const xml=new Map()
 function mapped(key,to){
  const file=graphics(fm,key),config=path.join(path.dirname(file),'config.xml')
  if(!xml.has(config))xml.set(config,fs.readFileSync(config,'utf8'))
  const from=path.basename(file,'.png')
  const rule=new RegExp('<record\\s+from="'+from+'"\\s+to="graphics/pictures/'+to+'"\\s*/>')
  check(rule.test(xml.get(config)),'그래픽 연결 확인 필요 · '+from)
 }
 const seen=new Set()
 for(const {key,kind} of targets){
  check(kinds.includes(kind)&&!seen.has(key.toLowerCase())&&key.startsWith('99999auto/'),'킷 매핑 확인 필요')
  seen.add(key.toLowerCase());mapped(key,'team/'+deal.club+'/kits/'+kind)
 }
 check(kinds.every(kind=>targets.some(t=>t.kind===kind)),'킷 3종 확인 필요')
 for(const id of ids)mapped(faceKey(id),'chelsea2117/'+id)
}

async function sync(data,fm,{resume=false,draw=render}={}){
 const dir=path.join(data,'ChelseaKits'),reg=json(path.join(dir,'registration.json'))
 const store=openStore(dir,fm),{state}=store
 if(state.paused&&!resume)return {paused:true}
 const save=activeSave(data,fm,reg.scope)
 const {year,day,stamp}=save,sponsor=sponsorOf(year)
 check(!state.day||day>=state.day,'이전 저장본은 자동 적용하지 않습니다')
 const ids=lineup(save.players,reg.faces)
 check(ids.length,'연결된 선수 명단 확인 대기')
 const signature=sha(JSON.stringify([reg.scope,year,reg.targets,ids,reg.art]))
 const info={stamp,year,sponsor,count:ids.length}
 if(signature===state.signature)return {...info,id:state.id,changed:0}
 verifyConfig(fm,reg.targets,ids)
 const bytes=fs.readFileSync(path.join(dir,'art.json'))
 check(sha(bytes)===reg.art,'로고 또는 마스크 변경 확인 필요')
 const {assets,masks,opening={}}=JSON.parse(bytes)
 const entries=new Map(),pending=[]
 const same=year===state.year
 for(const {key,sha:source} of reg.targets){
  const entry=store.read(key)
  check(sha(entry.original)===source,'다른 킷 원본 감지')
  entries.set(key,{...entry,next:entry.data})
 }
 for(const id of ids){
  const key=faceKey(id),entry=store.read(key),layout=masks[id]
  check(layout&&sha(entry.original)===layout.sha,'프로필 원본 변경 확인 필요 · '+id)
  const row={...entry,next:entry.data}
  entries.set(key,row)
  if(same&&state.files[key])continue
  if(year===deal.first&&opening[id])row.next=png(Buffer.from(opening[id],'base64'),621)
  else pending.push({id,original:png(entry.original,621),mask:layout.mask,keeper:layout.keeper})
 }
 // Returning from loan and leaving the squad both start from the pristine photo.
 for(const key of Object.keys(state.files))if(!entries.has(key)){
  const entry=store.read(key)
  entries.set(key,{...entry,next:entry.original,release:true})
 }
 if(!same||pending.length){
  const openingKits=year===deal.first&&kinds.every(k=>opening[k])
  const {kits,faces}=await draw(year,assets,pending,!same&&!openingKits,reg.browser)
  for(const {id} of pending)entries.get(faceKey(id)).next=png(faces[id],621)
  if(!same){
   const folder=path.join(dir,'seasons',String(year))
   fs.mkdirSync(folder,{recursive:true})
   for(const kind of kinds){
    const data=year===deal.first&&opening[kind]?Buffer.from(opening[kind],'base64'):kits[kind]
    atomic(path.join(folder,kind+'.png'),png(data,414))
    for(const item of reg.targets)if(item.kind===kind)entries.get(item.key).next=data
   }
  }
 }
 const changed=store.commit(entries,{...info,day,signature},()=>{
  save.validate()
  verifyConfig(fm,reg.targets,ids)
 })
 return {...info,id:store.state.id,changed}
}

async function run(mode,data,fm){
 const dir=path.join(data,'ChelseaKits'),status=path.join(dir,'status.json')
 check(fs.existsSync(path.join(dir,'registration.json')),'설치 정보 없음')
 const lock=new DatabaseSync(path.join(dir,'lock.sqlite'))
 try{
  lock.exec('BEGIN IMMEDIATE')
  try{
   let value
   if(mode==='--restore')value={paused:true,changed:openStore(dir,fm).restore()}
   else{
    check(['--sync','--resume'].includes(mode),'지원하지 않는 명령')
    value=await sync(data,fm,{resume:mode==='--resume'})
   }
   atomic(status,JSON.stringify(value))
   return value
  }catch(e){
   atomic(status,JSON.stringify({error:e.message}))
   throw e
  }
 }finally{lock.close()}
}
module.exports={activeSave,sync,run,lineup}
if(require.main===module){
 const [mode,data,fm]=process.argv.slice(2)
 run(mode,data,fm).then(v=>console.log(JSON.stringify(v))).catch(e=>{
  console.error(e.message);process.exitCode=1
 })
}
