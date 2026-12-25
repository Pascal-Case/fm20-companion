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
const {shirtRegion}=require('../kits/shirt.js')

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

test('A shirt must have a connected, unobstructed blue or goalkeeper-green chest',()=>{
 for(const keeper of [false,true]){
  const rgba=new Uint8Array(621*621*4)
  const fill=(x,y,w,h)=>{
   for(let j=y;j<y+h;j++)for(let i=x;i<x+w;i++)
    rgba.set(keeper?[10,147,82,255]:[16,65,196,255],(j*621+i)*4)
  }
  fill(0,260,40,200)
  assert.throws(()=>shirtRegion(rgba,keeper),/가슴/)
  fill(55,390,510,231);fill(55,330,145,60);fill(420,330,145,60)
  const region=shirtRegion(rgba,keeper)
  assert.equal(region.shirt[270*621+24],0)
  assert.equal(region.shirt[350*621+310],0)
  assert.equal(region.shirt[440*621+310],1)
  assert.ok(region.sy>475&&region.sy<590)
  assert.throws(()=>shirtRegion(rgba,!keeper),/가슴/)
 }
})

test('Shoulders and sleeves stop at the jersey edge even where the crowd matches its hue',()=>{
 const n=621
 for(const keeper of [false,true]){
  const pixels=new Uint8Array(n*n*4)
  const expected=new Uint8Array(n*n)
  const fabric=keeper?[9,132,90,255]:[20,74,195,255]
  const crowd=keeper?[33,89,65,255]:[33,59,133,255]
  const center=keeper?290:325
  const shoulder=x=>324+Math.floor(Math.abs(x-center)*.32)
  const sleeve=y=>248+Math.floor((y-405)*.25)
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
   const dx=Math.abs(x-center)
   const inside=y>=shoulder(x)&&dx<=sleeve(y)&&(dx>90||y>=390)
   // A patch touches one shoulder. The other side stays blue/green to the frame.
   const backdrop=dx>153&&y>=305&&(x>center||y<540)
   expected[y*n+x]=inside
   pixels.set(inside?fabric:backdrop?crowd:[120,120,120,255],4*(y*n+x))
  }
  const {shirt,low}=shirtRegion(pixels,keeper)
  assert.ok(Math.abs(low-390)<=2)
  assert.equal(shirt.findIndex((v,i)=>v!==expected[i]),-1,'first misclassified pixel')
 }
})

test('A fold does not cut off a cropped sleeve and the opposite sleeve can taper in',()=>{
 const n=621,pixels=new Uint8Array(n*n*4)
 const right=y=>570-Math.floor(Math.abs(y-510)*.2)
 for(let y=255;y<n;y++)for(let x=0;x<n;x++){
  const top=330+Math.floor(Math.abs(x-310)*.3)
  const inside=y>=top&&x<=right(y)&&(Math.abs(x-310)>90||y>=390)
  const backdrop=x>450||x<150
  const fold=Math.abs(y-(top+35))<2
  const blue=fold?[77,121,244,255]:[20,74,195,255]
  pixels.set(inside?blue:backdrop?[35,64,136,255]:[122,122,122,255],4*(y*n+x))
 }
 const {shirt}=shirtRegion(pixels,false)
 for(let y=430;y<n;y++){
  assert.equal(shirt[y*n],1,'cropped sleeve')
  assert.equal(shirt[y*n+right(y)-2],1,'inside sleeve')
  assert.equal(shirt[y*n+right(y)+2],0,'outside sleeve')
 }
})

function signing(t){
 const env=setup(t),{root,write,save}=env
 const key='faces/001Chelsea/profiles/1999999988.png'
 const initial=sample(621,7),original=sample(621,5)
 const recruit={...player,name:'Signing',uid:31}
 const row={...link,id:'1999999988',name:'Signing',uid:31,day:'2118-06-30',
  keeper:true,sha:sha(original),installed:sha(initial)}
 const register=()=>write('Chelsea Facepack 2117/자동 업데이트/signings.json',JSON.stringify({scope:'career',faces:[row]}))
 write('Graphics/'+key,initial)
 write('ChelseaKits/originals/'+row.sha+'.png',original)
 const config='Graphics/faces/001Chelsea/profiles/config.xml'
 write(config,fs.readFileSync(path.join(root,config),'utf8')+'<record from="1999999988" to="graphics/pictures/chelsea2117/1999999988"/>')
 register()
 const snapshot=day=>save(day,1,[player,recruit])
 snapshot(row.day)
 return {...env,register,row,initial,original,key,snapshot,photo:()=>fs.readFileSync(path.join(root,'Graphics',key))}
}

test('A signing is picked up without re-installing kits and renews from the original',async t=>{
 const {root,initial,original,snapshot,photo,save,row}=signing(t)
 const draw=async(year,assets,entries)=>{
  const faces={}
  for(const item of entries){
   if(item.id===row.id){
    assert.equal(item.clean,true)
    assert.equal(item.keeper,true)
    assert.deepEqual(item.original,original)
   }
   faces[item.id]=sample(621,year)
  }
  const kit=sample(414,year)
  return {faces,kits:{home:kit,away:kit,third:kit}}
 }
 const apply=()=>sync(root,root,{draw})
 assert.equal((await apply()).count,2)
 assert.deepEqual(photo(),initial)
 snapshot('2118-07-01')
 assert.equal((await apply()).changed,5)
 assert.deepEqual(photo(),sample(621,2118))
 assert.equal((await apply()).changed,0)
 save('2118-07-02')
 assert.equal((await apply()).count,1)
 assert.deepEqual(photo(),original)
 snapshot('2118-07-03')
 assert.equal((await apply()).changed,1)
 assert.deepEqual(photo(),sample(621,2118))
})

test('Restore also covers newly fitted photos before the first Companion sync',async t=>{
 const {root,original,photo}=signing(t)
 assert.equal((await run('--restore',root,root)).changed,1)
 assert.deepEqual(photo(),original)
})

test('A mismatched birthday or an external edit cannot silently replace a signing',async t=>{
 const {root,register,row,write,key,photo}=signing(t)
 row.birthDay++;register()
 await assert.rejects(sync(root,root),/매핑/)
 row.birthDay--;register()
 const custom=sample(621,11)
 write('Graphics/'+key,custom)
 await assert.rejects(sync(root,root),/원본 변경/)
 await assert.rejects(run('--restore',root,root),/외부 변경/)
 assert.deepEqual(photo(),custom)
})
