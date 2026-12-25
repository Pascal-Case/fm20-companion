'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const {tmpdir}=require('node:os')
const {DatabaseSync}=require('node:sqlite')
const {seasonOf,sponsorOf}=require('../kits/season.js')
const {sync,run,lineup}=require('../kits/sync.cjs')
const {graphics,openStore,sha,json}=require('../kits/storage.cjs')

test('Chelsea renews in July, with seven Samsung seasons',()=>{
 assert.equal(seasonOf('2118-06-30'),2117)
 assert.equal(seasonOf('2118-07-01'),2118)
 assert.equal(seasonOf('2124-02-29'),2123)
 assert.throws(()=>seasonOf('2123-02-29'))
 assert.throws(()=>sponsorOf(2116))
 assert.equal(sponsorOf(seasonOf('2124-06-30')),'samsung')
 assert.equal(sponsorOf(seasonOf('2124-07-01')),'yokohama')
})
const player={uid:19,name:'Youth',identity:{relation:'first_team'},birth_year:2090,birth_day:7}
const link={id:'27',uid:19,name:'Youth',birthYear:2090,birthDay:7}
test('Only registered, unambiguous, in-squad photos are eligible',()=>{
 assert.deepEqual(lineup([player],[link]),['27'])
 assert.deepEqual(lineup([{...player,identity:{relation:'loan_out_candidate'}}],[link]),[])
 assert.deepEqual(lineup([],[link]),[])
 assert.throws(()=>lineup([player,player],[link]))
 assert.throws(()=>lineup([player],[{...link,birthYear:2091}]))
 assert.throws(()=>lineup([player],[{...link,name:'Other'}]))
 for(const key of ['../other.png','faces/001Chelsea/cutouts/27.png','faces/001Chelsea/profiles/../27.png'])
  assert.throws(()=>graphics('.',key),/경로/)
})

// Only exercise the storage header checks here. The offline browser exercises real PNGs.
function sample(side,marker){
 const data=Buffer.alloc(80,marker)
 data.set(Buffer.from('89504e470d0a1a0a0000000d49484452','hex'))
 data.writeUInt32BE(side,16);data.writeUInt32BE(side,20)
 data.set(Buffer.from('0000000049454e44ae426082','hex'),68)
 return data
}
function setup(t){
 const root=fs.mkdtempSync(path.join(tmpdir(),'kit-test-'))
 const dir=path.join(root,'ChelseaKits')
 const write=(key,data)=>{
  const file=path.join(root,key)
  fs.mkdirSync(path.dirname(file),{recursive:true})
  fs.writeFileSync(file,data)
 }
 const sql=new DatabaseSync(path.join(root,'terraces.sqlite3'))
 sql.exec('CREATE TABLE career_branches(id,scope); CREATE TABLE career_saves(id integer primary key,branch,source,stamp,size,day);'+
   "INSERT INTO career_branches VALUES(1,'career'),(2,'other')")
 t.after(()=>{
  sql.close()
  fs.rmSync(root,{recursive:true,force:true,maxRetries:3})
 })
 const save=(day,branch=1,players=[player])=>{
  const source='club 21170101.fm',year=Number(day.slice(0,4))
  write('games/'+source,day)
  const stat=fs.statSync(path.join(root,'games',source)),stamp=Math.trunc(stat.mtimeMs)
  write('save_squad.json',JSON.stringify({players,source,year,day_code:(Date.parse(day)-Date.UTC(year,0,1))/86400000+1,
   management:{as_of:day},source_size:stat.size,file_modified_unix_ms:stamp,club_id:542,
   history:{team_id:542,matches:[{us:0,sides:[{club_uid:630}]}]}}))
  sql.prepare('INSERT INTO career_saves(branch,source,stamp,size,day) VALUES(?,?,?,?,?)').run(branch,source,stamp,stat.size,day)
 }
 const face='faces/001Chelsea/profiles/27.png',original=sample(621,1)
 write('Graphics/'+face,original)
 write('Graphics/faces/001Chelsea/profiles/config.xml','<record from="27" to="graphics/pictures/chelsea2117/27" />')
 const prefix='99999auto/2d_demo/2d/League/'
 const targets=['home','away','third'].map(kind=>{
  const key=prefix+'630_'+kind+'.png',data=sample(414,1)
  write('Graphics/'+key,data)
  return {key,kind,sha:sha(data)}
 })
 write('Graphics/'+prefix+'config.xml',targets.map(({kind})=>'<record from="630_'+kind+'" to="graphics/pictures/team/630/kits/'+kind+'"/>').join('\n'))
 const art=JSON.stringify({masks:{27:{sha:sha(original)}}})
 write('ChelseaKits/art.json',art)
 write('ChelseaKits/registration.json',JSON.stringify({art:sha(art),scope:'career',targets,faces:[link]}))
 const read=()=>fs.readFileSync(path.join(root,'Graphics',face))
 return {root,dir,read,save,write,face,original,targets}
}
test('Season change uses originals, skips identical saves, rejects stale or parallel saves, restores and pauses',async t=>{
 const {root,read,save,original,dir,write}=setup(t)
 let renders=0
 const draw=async(year,assets,photos)=>{
  renders++
  assert.deepEqual(photos[0].original,original)
  const data=sample(414,year)
  return {kits:{home:data,away:data,third:data},faces:{27:sample(621,year)}}
 }
 const apply=()=>sync(root,root,{draw})
 save('2118-06-30')
 const first=await apply()
 assert.equal(first.changed,4)
 assert.equal(first.id,json(path.join(dir,'state.json')).id)
 assert.equal((await apply()).changed,0)
 save('2118-07-01',2)
 await assert.rejects(apply(),/경력/)
 save('2118-07-01')
 write('games/club 21170101.fm','changed')
 await assert.rejects(apply(),/분석 대기/)
 save('2118-07-01')
 assert.equal((await apply()).changed,4)
 assert.deepEqual(read(),sample(621,2118))
 assert.equal(renders,2)
 save('2118-06-30')
 await assert.rejects(apply(),/이전/)
 assert.equal((await run('--restore',root,root)).changed,4)
 assert.deepEqual(read(),original)
 assert.equal((await apply()).paused,true)
})
test('An interrupted batch rolls back and never overwrites a manual edit',t=>{
 const {root,dir,read,write,face,original}=setup(t)
 const store=openStore(dir,root),batch=new Map([[face,{...store.read(face),next:sample(621,4)}]])
 let checks=0
 assert.throws(()=>store.commit(batch,{},()=>{if(++checks===2)throw Error('new save')}),/new save/)
 assert.deepEqual(read(),original)
 assert.equal(store.commit(batch,{}),1)
 const custom=sample(621,9)
 write('Graphics/'+face,custom)
 assert.throws(()=>openStore(dir,root).restore(),/외부 변경/)
 assert.deepEqual(read(),custom)
})
