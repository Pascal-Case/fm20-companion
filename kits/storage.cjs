'use strict'
const fs=require('node:fs')
const path=require('node:path')
const crypto=require('node:crypto')
const sha=data=>crypto.createHash('sha256').update(data).digest('hex')
const json=file=>JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''))
function check(ok,reason){if(!ok)throw Error(reason)}
function atomic(file,data){
 const stage=file+'.'+crypto.randomUUID()+'.tmp'
 try{
  fs.writeFileSync(stage,data,{flag:'wx',flush:true})
  fs.renameSync(stage,file)
 }finally{fs.rmSync(stage,{force:true})}
}
function png(data,dim){
 check(data.length>=45&&data.length<=3*1024*1024&&data.subarray(0,8).toString('hex')==='89504e470d0a1a0a'&&
  data.subarray(-8).toString('hex')==='49454e44ae426082'&&
  (!dim||(data.readUInt32BE(16)===dim&&data.readUInt32BE(20)===dim)),'PNG 규격 확인 필요')
 return data
}
function graphics(fm,key){
 check(typeof key==='string'&&!key.includes('\\')&&!key.includes(':')&&!key.split('/').some(k=>!k||k==='.'||k==='..'),'잘못된 그래픽 경로')
 check(/^faces\/001Chelsea\/profiles\/[1-9]\d{0,9}\.png$/.test(key)||
  /^99999auto\/2d_[^/]+\/2d\/.+\/(?:chelsea_?[123]|630_(?:home|away|third))\.png$/i.test(key),'첼시 전용 경로가 아닙니다')
 const root=fs.realpathSync(path.join(fm,'Graphics')),file=path.join(root,key)
 check(fs.realpathSync(file).toLowerCase()===file.toLowerCase()&&fs.lstatSync(file).isFile(),'연결된 그래픽 경로 확인 필요')
 return file
}
// Immutable originals live outside FM. Retain a single undo set while a batch is in flight.
function openStore(dir,fm){
 const history=path.join(dir,'originals'),undo=path.join(dir,'undo')
 const stateFile=path.join(dir,'state.json'),journal=path.join(dir,'pending.json')
 for(const folder of [history,undo])fs.mkdirSync(folder,{recursive:true})
 function object(folder,id){
  check(/^[a-f0-9]{64}$/.test(id),'백업 식별자 오류')
  const bytes=fs.readFileSync(path.join(folder,id+'.png'))
  check(sha(png(bytes))===id,'백업 손상 확인 필요')
  return bytes
 }
 function retain(folder,data){
  const digest=sha(png(data)),file=path.join(folder,digest+'.png')
  if(!fs.existsSync(file))atomic(file,data)
  object(folder,digest)
  return digest
 }
 function recover(){
  if(!fs.existsSync(journal))return
  const batch=json(journal)
  const done=fs.existsSync(stateFile)&&json(stateFile).id===batch.id
  if(!done)for(const entry of batch.rows){
   const file=graphics(fm,entry.key),actual=sha(fs.readFileSync(file))
   if(actual===entry.before)continue
   check(actual===entry.after,'중단된 갱신 뒤 외부 변경 감지. 복원 보류')
   atomic(file,object(undo,entry.before))
  }
  fs.unlinkSync(journal)
  for(const {before} of batch.rows)if(/^[a-f0-9]{64}$/.test(before))fs.rmSync(path.join(undo,before+'.png'),{force:true})
 }
 recover()
 const state=fs.existsSync(stateFile)?json(stateFile):{files:{}}
 function read(key,first){
  const data=png(fs.readFileSync(graphics(fm,key))),record=state.files[key]
  // A signing may have been installed by the standalone generator while Companion was closed.
  if(!record&&first&&sha(data)===first.installed)return {original:object(history,first.sha),data}
  if(!record)return {original:data,data}
  check(sha(data)===record.installed,'외부 변경 감지. 덮어쓰지 않았습니다 · '+path.basename(key))
  return {original:object(history,record.source),data}
 }
 function commit(entries,metadata,validate=()=>{}){
  const rows=[],id=crypto.randomUUID(),files={}
  for(const [key,entry] of entries){
   const after=sha(png(entry.next)),before=sha(entry.data)
   const source=retain(history,entry.original)
   if(!entry.release)files[key]={source,installed:after}
   if(before!==after)rows.push({key,before:retain(undo,entry.data),after})
  }
  const next={...metadata,files,id}
  validate()
  for(const [key,entry] of entries)check(sha(fs.readFileSync(graphics(fm,key)))===sha(entry.data),'동시 수정 감지')
  atomic(journal,JSON.stringify({id,rows}))
  try{
   for(const row of rows){
    const target=graphics(fm,row.key)
    check(sha(fs.readFileSync(target))===row.before,'원본 변경 감지')
    atomic(target,entries.get(row.key).next)
    check(sha(fs.readFileSync(target))===row.after,'설치 확인 실패')
   }
   validate()
   atomic(stateFile,JSON.stringify(next))
   Object.assign(state,next)
  }finally{recover()}
  return rows.length
 }
 function restore(signings=new Map()){
  const entries=new Map()
  for(const key of new Set([...Object.keys(state.files),...signings.keys()])){
   const first=signings.get(key),entry=read(key,first)
   if(first)check(sha(entry.original)===first.sha,'신규 프로필 외부 변경 감지')
   entries.set(key,{...entry,next:entry.original,release:true})
  }
  return commit(entries,{paused:true})
 }
 return {read,commit,restore,state}
}
module.exports={sha,json,check,atomic,graphics,openStore,png}
