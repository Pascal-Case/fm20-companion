'use strict'

const WorldScene=(()=>{
 // The 1600 × 900 stage uses ground contact points. A person is assembled on a
  // 64 × 96 pixel sheet, with the feet at (32,74). Only poses are cached.
 const tau=2*Math.PI, sin=Math.sin, cos=Math.cos, round=Math.round
 const clamp=n=>Math.max(0,Math.min(1,n))
 const ease=n=>n*n*(3-2*n)
 const mix=(a,b,t)=>a+(b-a)*t
 const blue=['#0b245d','#1644b3','#1864ee','#6dbbff']
 const tracksuit=['#07132e','#102861','#174395','#4d87ee']
 const white=['#646e97','#b3c6e8','#ebf2ff','#fff']
 const yellow=['#b3560d','#f1a90a','#ffdb34','#fff391']
 const bib=['#922b17','#df5318','#ff8a21','#ffcf61']
 const jackets=[tracksuit,blue,['#25192a','#493340','#845541','#c28657'],['#131b2c','#25374a','#465f72','#7b9dae'],['#182743','#12606c','#32878e','#6adace']]
 const complexions=[
  ['#914930','#d37e4a','#ffbd7a','#ffe2a9'],
  ['#763327','#b75938','#e89259','#ffc58d'],
  ['#492434','#834032','#b76143','#ec9960'],
  ['#381f2c','#582428','#853d2e','#be6d44']
 ]
 const haircuts=[
  ['#090d21','#18142c','#33253f','#624156'],
  ['#32182a','#5c3026','#9c4c2f','#e29454'],
  ['#5a352f','#ae692e','#e6a949','#ffe294'],
  ['#15172d','#27314b','#4c607e','#8998b1']
 ]
 const outline='#0a1024'
 // Estimate only palette and sprite variants. Never paste photographic pixels
 // onto the sprite. FM cutouts are transparent, centered frontal portraits.
 function appearance(image){
  if(image.naturalWidth<24||image.naturalHeight<24)return null
  const tile=document.createElement('canvas')
  tile.width=tile.height=96
  const ctx=tile.getContext('2d',{willReadFrequently:true})
  ctx.drawImage(image,0,0,96,96)
  const data=ctx.getImageData(0,0,96,96).data
  const solid=(x,y)=>data[(y*96+x)*4+3]>150
  let top=96,bottom=-1,left=96,right=-1
  for(let y=0;y<96;y++)for(let x=0;x<96;x++)if(solid(x,y)){
   top=Math.min(top,y);bottom=Math.max(bottom,y)
   if(y<80){left=Math.min(left,x);right=Math.max(right,x)}
  }
  const h=bottom-top+1,w=right-left+1
  if(h<32||w<20||w>93||w<h*.42||w>h*.97)return null
  // Coordinates in percent of portrait height, measured from the crown.
  function sample(dx,dy){
   const x=round((left+right)/2+h*dx/100),y=round(top+h*dy/100)
   if(x<0||x>=96||!solid(x,y))return null
   return data.subarray((y*96+x)*4,(y*96+x)*4+3)
  }
  const median=values=>values.sort((a,b)=>a-b)[values.length>>1]
  function area(xs,ys){
   const pixels=xs.flatMap(x=>ys.map(y=>sample(x,y))).filter(Boolean)
   return pixels.length?[0,1,2].map(c=>median(pixels.map(v=>v[c]))):null
  }
  const cheeks=area([-19,-14,14,19],[50,52,54,56])
  const crown=area([-11,-7,0,7,11],[7,9,11,13])
  if(!cheeks||!crown)return null
  const light=([r,g,b])=>r*.3+g*.6+b*.1
  const base=light(cheeks),dark=light(crown)
  if(base<30||base>242)return null
  const rgb=v=>'rgb('+v.map(n=>Math.max(0,Math.min(255,round(n)))).join(',')+')'
  const skin=[.53,.84,1.14,1.36].map(k=>rgb([cheeks[0]*k+14,cheeks[1]*k-5,cheeks[2]*k*.87+5]))
  const hair=crown[0]-crown[2]>45&&dark<78?['#411726','#8a341e','#cb5b20','#ffab50']:
   dark>79?['#452d29','#925e36','#dca15b','#ffdb88']:
   dark>44?['#291626','#522d28','#85513a','#bb8055']:['#0e1022','#211a24','#3e3038','#655263']
  // Width and hairline distinguish a cropped cut, a fringe, curls and a part.
  const widthAt=y=>Array.from({length:80},(_,i)=>sample(i-40,y)).filter(Boolean).length
  const spread=widthAt(25),volume=widthAt(12)
  const fringe=[-12,-6,0,6,12].filter(x=>light(sample(x,24)||cheeks)<base*.68).length
  const gaps=[9,14,19,24].some(y=>[-1,1].some(s=>sample(31*s,y)&&!sample(26*s,y)))
  const style=dark>base*.87?'shaved':gaps?'locks':dark>79?'sweep':
   spread>=64||volume>=55?'curls':fringe>=3?'fringe':dark<40&&spread<=60?'crop':
   volume>=51?'sweep':'part'
  // Compare the jaw and upper lip with the same person's cheeks. A single
  // dark mouth pixel or a shadow under the chin should not become a beard.
  const ratio=(xs,ys)=>light(area(xs,ys)||cheeks)/base
  const jaw=ratio([-18,-15,15,18],[70,72,74,76])
  const chin=ratio([-6,-3,0,3,6],[80,82,84])
  const lip=ratio([-8,-6,-4,4,6,8],[65,66,67,68])
  const beard=jaw<.73&&chin<.58&&lip<.84?'full':lip<.60&&jaw<.88?'goatee':
   lip<.66&&jaw>.88?'moustache':jaw<.79&&chin<.91&&lip<.81?'stubble':'none'
  return {skin,hair,style,beard}
 }
 function outfit(a){
  const spectator=['fan','pub','stand','stall','child','parent'].includes(a.kind)
  const isPlayer=['field','keeper','slalom','gym'].includes(a.kind)
  let top=isPlayer?blue:tracksuit
  if(a.kind==='keeper')top=yellow
  if(a.bib)top=bib
  if(spectator)top=jackets[(a.seed>>>6)%jackets.length]
  if(a.kind==='doctor')top=white
  if(a.kind==='steward')top=yellow
  if(a.kind==='grounds')top=jackets[4]
  if(a.suit)top=tracksuit
  return {skin:a.photo?.skin||complexions[(a.seed>>>4)%4],hair:a.photo?.hair||haircuts[(a.seed>>>11)%4],top,
   short:isPlayer&&!a.suit,fan:spectator,hat:a.kind==='grounds'||a.kind==='child'||spectator&&a.seed%3===0,scarf:spectator&&a.kind!=='child'&&a.seed%4!==3}
 }
 // Square brushes keep the same hard-edged silhouette at every joint angle.
 function sprite(a,mode,step,back,pose){
  const key=pose?pose.tile:mode+step+back
  a.frames??=new Map()
  if(key&&a.frames.has(key))return a.frames.get(key)
  // Grounded strides have continuous joint angles. Repaint one small sheet
  // per moving athlete instead of growing a cache for every sampled angle.
  const tile=!key&&a.motionTile||document.createElement('canvas')
  if(tile.width!==64){tile.width=64;tile.height=96}
  const g=tile.getContext('2d')
  if(!key){a.motionTile=tile;g.clearRect(0,0,64,96)}
  const {skin,hair,top,short,fan,hat,scarf}=a.look??=outfit(a)
  const walk=mode==='walk'||mode==='run'
  const kick=mode==='kick', catchBall=mode==='catch', seated=mode==='seat'
  const phase=tau*step/12
  const stride=pose?.stride??(walk?sin(phase):0)
  const reach=kick?pose.swing:catchBall?step/10:0
  const brace=pose?.brace||0,dip=pose?.scoop||0,jump=pose?.head||0
  const quad=pose?.quad||0,drink=pose?.drink||0
  const bend=(pose?.bend||0)+dip*.54+brace*.28,weight=pose?.weight||0
  const stretch=mode==='stretch'?sin(Math.PI*pose.phase):0
  const bob=round((pose?.bob??(walk?-Math.abs(stride)*2:.68*sin(phase)))+bend*12+weight+stretch*3+(pose?.trap||0)*2+(pose?.nod||0)*2)
  const lean=round((pose?.lean??(mode==='run'?2:0))-reach*2+weight+bend*6+(pose?.shift||0)*2+jump*4+quad*2)
  function rect(x,y,w,h,c){
   g.fillStyle=c;g.fillRect(round(x),round(y),w,h)
  }
  function block(x,y,w,h,c){
   rect(x+1,y,w-2,h,c);rect(x,y+1,w,h-2,c)
  }
  function stroke(x,y,u,v,w,c){
   const n=Math.max(1,Math.ceil(Math.max(Math.abs(x-u),Math.abs(y-v))))
   for(let i=0;i<=n;i++)rect(mix(x,u,i/n)-w/2,mix(y,v,i/n)-w/2,w,w,c)
  }
  function limb(x,y,u,v,w,pal){
   stroke(x,y,u,v,w+2,outline)
   stroke(x,y,u,v,w,pal[0])
   stroke(x+1,y-1,u+1,v-1,w-2,pal[2])
   stroke(x+2,y-2,u+2,v-2,1,pal[3])
  }
  function leg(side){
   const far=side===1
   const base=32+side*4
   const foot=pose?.feet?.[far?1:0]
   const travel=foot?.x??stride*side*(mode==='run'?10:7)
   const lifted=foot?foot.lift/6:walk?Math.max(0,cos(phase)*side):0
   const swing=kick&&far?reach:0
   const bootX=seated?base+6:base+travel+swing*12+(far?(pose?.trap||0)*4:-quad*11)+side*brace*2
   const bootY=seated?66:71+(foot?.y??-lifted*(mode==='run'?7:4))-
    (swing<0?-swing*8:Math.max(0,swing-.52)*21*(pose?.power||1))-(far?jump*4:quad*18+jump*6)
   const kneeX=mix(base,bootX,.55)+2+lifted*3+Math.abs(swing)*4+bend*5+(seated?4:0)
   const kneeY=mix(52+bob,bootY,.5)-(seated?5:0)-Math.abs(swing)*3
   limb(base,51+bob,kneeX,kneeY,6,short?skin:tracksuit)
   limb(kneeX,kneeY,bootX,bootY,5,short?top===yellow?yellow:blue:tracksuit)
   if(short){
    limb(base,51+bob,mix(base,kneeX,.6),mix(51+bob,kneeY,.6),7,top===yellow?tracksuit:white)
    rect(kneeX-2,kneeY,5,1,white[3])
   }
   block(bootX-4,bootY-2,11,6,outline)
   rect(bootX-3,bootY,8,2,white[2])
   rect(bootX+1,bootY-1,3,1,top[3]);rect(bootX-3,bootY+2,8,1,'#7a88af')
  }
  const scarfUp=pose?.scarf||0,hello=pose?.wave||0,camera=pose?.camera||0
  const camY=44+bob-17*camera
  const cloth=43+bob-35*scarfUp
  function arm(side){
   const x=32+lean+side*7,y=38+bob
   const wave=side===1?(mode==='wave'?1:hello):0
   const up=catchBall?reach:mode==='signal'&&side===1?pose.phase:wave
   const swing=-stride*side
   let ex=x+side*3+swing*4,ey=y+7-up*12
   let hx=ex+swing*6+2+side*up*2,hy=ey+6-up*14
   if(mode==='run'){hx+=3;hy-=4}
   if(kick){hx+=side*6*weight;hy-=7*weight;ey-=3*weight}
   if(mode==='signal'&&side===1){hy-=9*up;hx+=3*up;ex+=6*up}
   if(stretch){hx-=side*6*stretch;hy-=12*stretch;ey-=5*stretch}
   if(bend&&side===1){hx=49;hy+=6*bend}
   if(wave){ex+=5*wave;hx+=(4+4*sin(phase*2))*wave;hy-=(7+cos(phase))*wave}
   if(pose?.reach&&side===1){hx+=10*pose.reach;hy-=15*pose.reach;ex+=4*pose.reach}
   if(a.kind==='child'){
    hx=32+side*16;hy=cloth+2;ex+=side*(2+scarfUp*4);ey-=scarfUp*20
    if(pose?.phone&&side>0){hy-=pose.phone*12;hx+=pose.phone*4}
   }
   if(pose?.umbrella!=null&&side===1&&!pose.reach){hx=47;hy=42;ex=48;ey=46}
   if(seated){hx=x+5;hy=y+10}
   if(a.kind==='press'){
    hx=side>0?48:39;hy=camY+4;ex+=4;ey-=camera*5
    if(side>0&&pose?.signal){hx+=6*pose.signal;hy-=28*pose.signal;ey-=11*pose.signal}
   }
   if(a.kind==='arrival'&&side<0){hx=16;hy=49;ex=21;ey=43}
   if(brace||jump){hx+=side*(6*brace+7*jump);hy-=6*brace+10*jump;ex+=side*(3*brace+4*jump)}
   if(pose?.save){
    const u=pose.save
    hx=mix(hx,46+side*5,u);hy=mix(hy,36-16*pose.high+21*dip,u)
    ex=mix(ex,41+side*7,u);ey=mix(ey,45-13*pose.high+5*dip,u)
   }
   if(quad){
    hx=mix(hx,side<0?18:54,quad);hy=mix(hy,side<0?51:34,quad)
    ex+=side*quad*3;ey-=side>0?quad*7:0
   }
   if(drink&&side<0){
    hx=mix(hx,46,drink);hy=mix(hy,31,drink);ex+=drink*10;ey-=drink*2
   }
   if(pose?.cart){hx=32+17*pose.face;hy=48;ex+=5*pose.face}
   if(pose?.bag&&side===-pose.face){hx=mix(hx,32+16*side,pose.bag);hy=mix(hy,50,pose.bag)}
   limb(x,y,ex,ey,5,top)
   limb(ex,ey,hx,hy,4,short?skin:top)
   block(hx-3,hy-3,7,7,outline)
   block(hx-2,hy-2,5,5,a.kind==='keeper'?white[3]:skin[2])
  }
  if(a.kind==='arrival'){
   const offset=round(stride)
   stroke(16,49,11,63,2,outline)
   block(2,56+offset,14,17,outline)
   block(3,57+offset,12,14,tracksuit[2])
   rect(4,58+offset,6,12,tracksuit[1]);rect(5,58+offset,3,1,white[3])
   rect(12,58+offset,1,11,blue[3]);rect(4,72+offset,3,3,outline);rect(12,72+offset,3,3,outline)
  }
  leg(1);leg(-1)
  arm(1)
  g.translate(lean,bob)
  block(23,33,19,21,outline)
  block(24,34,17,19,top[0]);block(25,34,15,16,top[1]);block(28,35,12,13,top[2])
  rect(30,35,9,1,top[3]);rect(25,36,2,11,top[2])
  rect(29,50,10,1,top[2]);rect(39,42,1,6,top[1])
  rect(29,33,8,4,skin[0]);rect(31,34,5,3,skin[2])
  if(!back){
   block(36,38,4,4,white[3]);rect(37,39,2,2,blue[2])
   if(!short)rect(33,37,1,13,white[2])
  }else rect(27,36,12,1,top[3])
  if(a.kind==='passenger'&&a.seed%3!==1){
   stroke(26,35,40,50,4,outline);stroke(26,35,40,50,2,tracksuit[3])
   block(33,46,14,9,outline);rect(34,47,12,5,tracksuit[1]);rect(40,48,4,1,white[2])
  }
  if(scarf){
   block(22,34,21,6,outline);rect(23,35,19,4,blue[2])
   rect(26,35,3,4,white[2]);rect(34,35,3,4,white[2]);rect(36,38,5,11,blue[2])
   rect(36,41,5,3,white[2]);rect(36,46,5,2,white[2])
  }
  // Every head shares the same pixel grid, jaw and collar as the body.
  if(pose?.glance&&!pose.front){g.translate(65,0);g.scale(-1,1)}
  const style=a.photo?.style||((a.seed>>>12)%3===0?'curls':'part')
  const beard=a.kind==='child'?'none':a.photo?.beard||(a.seed%5===0?'stubble':'none')
  block(22,15,21,20,outline)
  block(24,18,18,16,skin[0]);block(26,18,16,14,skin[2])
  rect(29,30,10,3,skin[1]);rect(32,32,7,1,skin[2]);rect(40,23,2,5,skin[3])
  if(style!=='shaved'){
   block(21,15,21,8,hair[0]);block(21,18,7,12,hair[0])
   block(22,16,18,6,hair[1]);rect(22,21,5,6,hair[1])
   if(style==='curls'||style==='locks'){
    block(22,14,21,7,hair[1])
    for(let i=0;i<5;i++){
     const y=[16,13,12,13,15][i],x=20+i*4
     block(x,y,7,7,hair[0]);block(x+1,y+1,6,5,hair[1])
     rect(x+1,y+1,4,2,hair[2]);rect(x+2,y+1,2,1,hair[3])
     if(style==='locks'){
      block(x-1,y-1,4,7,hair[0]);rect(x-1,y,2,4,hair[2])
      if(i===0||i===4)block(x+(i?5:-1),17,4,9,hair[0])
     }
    }
    rect(21,20,5,7,hair[1]);rect(26,21,3,3,hair[0])
   }else if(style==='crop'){
    rect(24,15,15,2,hair[2]);rect(26,15,7,1,hair[3])
    rect(27,20,15,2,skin[2]);rect(24,21,3,4,hair[2])
   }else{
    block(24,13,15,4,outline);rect(25,14,13,5,hair[2]);rect(27,14,9,1,hair[3])
    rect(32,18,11,3,hair[1]);rect(37,17,4,2,hair[2]);rect(22,17,3,6,hair[2])
    if(style==='fringe'){
     for(let i=0;i<4;i++){
      rect(26+4*i,18,3,5-i%2,hair[1]);rect(26+4*i,17,2,3,hair[2])
     }
    }else if(style==='sweep'){
     block(28,12,14,6,hair[0]);rect(28,13,12,4,hair[2]);rect(30,13,9,1,hair[3])
     rect(37,15,6,5,hair[1]);rect(41,18,3,6,hair[1])
    }else rect(25,20,8,3,hair[1])
   }
  }else{
   block(23,16,18,9,skin[2]);rect(26,16,11,2,skin[3])
  }
  if(back)block(23,19,19,14,style==='shaved'?skin[1]:hair[1])
  else{
   block(23,25,5,5,skin[1]);rect(24,26,3,2,skin[3])
   for(const x of pose?.front?[28,36]:[31,39]){
    rect(x-1,23,4,1,hair[0])
    if(pose?.blink||pose?.wink&&x>32)rect(x-1,26,4,1,outline)
    else{rect(x,25,2,3,outline);rect(x-1,25,1,2,white[3])}
   }
   const center=pose?.front?32:36
   rect(center+1,28,2,1,skin[1]);rect(center-2,30,5,1,outline);rect(center+2,29,2,1,outline)
   if(pose?.smile){rect(center-3,29,1,2,outline);rect(center-2,30,5,2,white[3]);rect(center-2,32,5,1,skin[0])}
   if(beard==='full'||beard==='stubble'){
    const tone=beard==='full'?hair[1]:skin[0]
    block(27,29,4,5,tone);rect(30,32,11,2,tone);rect(41,29,1,4,tone)
    if(beard==='full'){rect(30,31,3,2,tone);rect(32,34,8,1,hair[0])}
   }
   if(beard==='goatee')block(center-3,32,7,3,hair[1])
   if(['full','goatee','moustache'].includes(beard))rect(center-4,29,9,1,hair[1])
  }
  if(hat||a.kind==='coach'){
   block(21,13,21,8,outline);block(22,14,19,6,blue[1])
   rect(25,14,10,2,blue[2]);rect(23,19,18,2,white[3]);rect(31,16,4,3,white[3])
   if(!back)rect(33,20,13,2,outline)
  }
  g.setTransform(1,0,0,1,0,0)
  arm(-1)
  if(drink){
   g.save();g.translate(round(mix(23,46,drink)),round(mix(51,31,drink)))
   g.rotate(-drink*1.95)
   block(-4,-6,9,16,outline);block(-3,-5,7,14,'#0d9cc5')
   rect(-3,-3,7,4,'#afefff');rect(1,2,2,6,'#52e3f9');rect(-2,-8,5,3,'#ffffff')
   g.restore()
  }
  if(a.kind==='child'){
   block(12,cloth-2,41,8,blue[0])
   for(let x=13;x<52;x+=3)rect(x,cloth-1,3,6,(x-13)%12<6?white[2]:blue[2])
   for(const x of [10,53])for(let j=0;j<3;j++)rect(x,cloth-2+3*j,2,1,white[3])
   if(pose?.loose)for(let i=0;i<5;i++){
    const y=cloth-1-pose.loose*(i*2+2*sin(phase+i*.82))
    rect(51+i*2,y-1,4,7,outline)
    rect(51+i*2,y,3,5,i%2?blue[2]:white[2])
   }
   if(pose?.phone){
    const y=cloth-4-11*pose.phone
    block(48,y,9,13,outline);rect(49,y+2,7,9,'#69dbff');rect(51,y+3,4,3,white[3])
   }
  }
  if(a.kind==='press'){
   block(36,camY-2,14,11,outline);rect(48,camY,7,7,'#343555');rect(54,camY-1,2,9,outline)
   rect(38,camY,6,3,white[2]);rect(40,camY-5,7,4,outline);rect(41,camY-4,5,2,white[3])
   if(pose?.signal>.67){rect(54,15,4,7,outline);rect(55,16,2,7,skin[2])}
  }
  if(a.kind==='coach'&&!bend){
   block(36,40,12,16,outline);rect(37,41,10,14,white[2]);rect(39,44,6,1,blue[2]);rect(39,48,4,1,tracksuit[1])
  }
  if(key)a.frames.set(key,tile)
  return tile
 }
 function mount(canvas,bus,actors,options,place){
  const ctx=canvas.getContext('2d')
  const {night,drill,away}=options
  const actorsOf=kind=>actors.filter(a=>a.kind===kind)
  const first=kind=>actors.find(a=>a.kind===kind)
  const players=actorsOf('field'),squad=actors.filter(a=>a.kind==='player'||a.kind==='passenger')
  const previous=options.previous
  const loose=previous?.flight&&!players.some(a=>a.key===previous.flight.receiver)?previous.flight:null
  const practice=!night&&WorldDrills.create({...options,loose,count:players.length,keeper:!!first('keeper')})
  players.forEach((p,i)=>{
   p.suit=drill==='travel'
   p.bib=drill==='wide'?i===3||i===5:drill==='press'?i>=Math.min(4,players.length-1):
    ['finish','corner','pass'].includes(drill)&&(i===1||i===4||i===6)
  })
  const streetScene=night&&WorldBridge.create({...options,count:squad.length})
  const crowd=[]
  const particles=Array.from({length:152},()=>[Math.random(),Math.random(),Math.random()])
  const layers=[]
  const stillTime=night?(squad.length?streetScene.photo+(away?0:1.18):0):WorldDrills.still[drill]
  let time=previous&&!loose?previous.time:options.paused&&!loose?stillTime||0:0
  let last=0,frame=0,visible=true,paused=true,closed=false,revision=0
  function shade(x,y,w,h,alpha=.3){
   ctx.fillStyle='rgba(6,14,29,'+alpha+')';ctx.beginPath();ctx.ellipse(x,y,w,h,0,0,tau);ctx.fill()
  }
  function behindStall(){
   ctx.beginPath();ctx.moveTo(0,0);ctx.lineTo(1101,0);ctx.lineTo(1101,646)
   ctx.lineTo(1124,647);ctx.lineTo(1124,900);ctx.lineTo(0,900);ctx.closePath();ctx.clip()
  }
  function person(a,x,y,h,facing,mode='idle',progress=0,back=false,lift=0,opacity=1,pose=null){
   if(!a||opacity<=0||x < -h||x>1600+h)return
   const s=h/60
   const step=mode==='kick'||mode==='catch'?round(10*progress):Math.floor((progress%1+1)%1*12)
   if(opacity>.6&&(!pose?.step||pose.distance>39))a.pos={x,y:y-lift,h:h*1.05}
   layers.push({y:pose?.gate?Math.min(y,495):pose?.step?Math.max(550,y):y,paint(){
    ctx.save()
    ctx.globalAlpha=opacity
    if(pose?.stall)behindStall()
    if(pose?.step&&pose.distance<68){
     // Mask the inset steps with the windscreen pillar and the door jamb.
     const right=625+80*ease(clamp((pose.distance-29)/37))
     ctx.beginPath();ctx.moveTo(579,427);ctx.lineTo(right,427)
     ctx.lineTo(right,586);ctx.lineTo(710,611);ctx.lineTo(710,690)
     ctx.lineTo(532,690);ctx.lineTo(532,633);ctx.lineTo(579,611);ctx.closePath();ctx.clip()
    }
    if(mode!=='seat'&&(!pose?.step||pose.distance>67))shade(x,y+1,h*.24,h*.052,.34)
    ctx.translate(round(x),round(y-lift))
    ctx.scale(facing*s,s)
    ctx.drawImage(sprite(a,mode,step,back,pose),-32,-74)
    ctx.restore()
   }})
  }
  function ball(x,y,z,r=16){
   layers.push({y:y+3,paint(){
    shade(x,y,r*(1-z/400),r*.35)
    ctx.save();ctx.translate(round(x),round(y-z-r));ctx.rotate((x+y*.45+z*.15)/r)
    ctx.beginPath();ctx.arc(0,0,r,0,tau);ctx.fillStyle='#fff';ctx.fill()
    ctx.strokeStyle='#11264d';ctx.lineWidth=2;ctx.stroke()
    ctx.fillStyle='#152559'
    ctx.fillRect(-.25*r,-.24*r,.5*r,.5*r)
    for(let i=0;i<5;i++){ctx.rotate(tau/5);ctx.fillRect(-r*.18,-r*.93,r*.36,r*.3)}
    ctx.restore()
   }})
  }
  function athlete(a,p,opacity=1){
   if(!p)return
   const simple=p.mode==='idle'&&!p.bend&&!p.glance&&!p.shift&&!p.trap&&!p.front&&!p.wave&&!p.nod&&
    !p.quad&&!p.drink&&!p.brace&&!p.save&&!p.head&&!p.reach&&!p.bag&&!p.cart
   person(a,p.x,p.y,p.h,p.face,p.mode,p.phase,false,p.lift||0,opacity,simple?null:p)
  }
  function trainingCone(cone,tilt=0){
   const [x,y]=cone
   layers.push({y,paint(){
    shade(x+tilt*13,y,23+tilt*8,6)
    ctx.save();ctx.translate(x+tilt*9,y-tilt*12);ctx.rotate(tilt*1.43)
    for(let i=0;i<9;i++){
     ctx.fillStyle=i===3||i===4?'#fff4cf':'#dd4d0c'
     ctx.fillRect(-5-i,-36+i*4,10+i*2,4)
     ctx.fillStyle=i===3||i===4?'#fff':'#ff9a27'
     ctx.fillRect(-2-i,-36+i*4,5+i,4)
    }
    ctx.fillStyle='#893415';ctx.fillRect(-19,-6,38,7)
    ctx.fillStyle='#ff8021';ctx.fillRect(-19,-8,38,6)
    ctx.restore()
   }})
  }
  function cornerProps({cone,tilt,flag}){
   trainingCone(cone,tilt)
   layers.push({y:flag[1],paint(){
    const [fx,fy]=flag
    ctx.save();ctx.translate(fx,fy)
    ctx.lineWidth=4;ctx.strokeStyle='#fffce3';ctx.beginPath()
    ctx.moveTo(125,36);ctx.lineTo(0,0);ctx.lineTo(121,-36)
    ctx.moveTo(52,15);ctx.ellipse(0,0,67,24,0,-.72,.72);ctx.stroke()
    shade(0,0,11,4)
    ctx.fillStyle='#13214b';ctx.fillRect(-4,-142,8,142)
    ctx.fillStyle='#ffdc68';ctx.fillRect(-3,-141,5,139)
    for(let i=0;i<15;i++){
     const wave=round(4*sin(time*3.4-i*.38))
     ctx.fillStyle=i>5&&i<9?'#f5ffff':i<10?'#287afa':'#1446ae'
     ctx.fillRect(-4-i*4,-140+wave,4,32-round(i*.65))
    }
    ctx.restore()
   }})
  }
  function targetBoard(){
   layers.push({y:447,paint(){
    ctx.fillStyle='#152856';ctx.fillRect(1363,391,105,58)
    ctx.fillStyle='#fff';ctx.fillRect(1368,396,95,53)
    ctx.fillStyle='#2476e9';ctx.fillRect(1374,403,83,46)
    ctx.fillStyle='#fff';ctx.fillRect(1403,416,23,21)
   }})
  }
  function equipment(x,y,lift,i){
   layers.push({y,paint(){
    const k=(47+y*.185)/60
    shade(x,y,10*k,2.6*k)
    ctx.save();ctx.translate(round(x),round(y-lift*6));ctx.scale(k,k)
    ctx.fillStyle=outline;ctx.fillRect(-4,-19,9,10)
    ctx.fillStyle='#98b6c9';ctx.fillRect(-3,-18,7,8)
    ctx.fillStyle=outline;ctx.fillRect(-2,-17,5,7)
    ctx.fillStyle='#071634';ctx.fillRect(-10,-16,20,15);ctx.fillRect(-8,-17,16,16)
    ctx.fillRect(-7,-2,4,3);ctx.fillRect(4,-2,4,3)
    ctx.fillStyle=i%2?'#164485':'#2656b6';ctx.fillRect(-9,-15,18,12)
    ctx.fillStyle='#81baff';ctx.fillRect(-7,-15,14,1)
    ctx.fillStyle='#092253';ctx.fillRect(-6,-14,2,11);ctx.fillRect(5,-14,2,11)
    ctx.fillStyle='#ffdb51';ctx.fillRect(-3,-13,5,2)
    ctx.fillStyle=white[2];ctx.fillRect(3,-10,4,3)
    ctx.restore()
   }})
  }
  function groundCare(p){
   const x=round(p.x+96),y=round(p.y)
   layers.push({y:y+.6,paint(){
    shade(x,y+1,64,12)
    ctx.save();ctx.translate(x,y)
    ctx.lineWidth=8;ctx.strokeStyle=outline;ctx.beginPath()
    ctx.moveTo(-46,-73);ctx.lineTo(-13,-25);ctx.stroke()
    ctx.fillStyle='#102137';ctx.fillRect(-55,-31,113,22);ctx.fillRect(-29,-60,56,32)
    ctx.fillStyle='#289672';ctx.fillRect(-51,-26,106,14)
    ctx.fillStyle='#9ae3ae';ctx.fillRect(-51,-26,106,4)
    ctx.fillStyle='#d84e23';ctx.fillRect(-24,-56,47,20);ctx.fillStyle='#ffa83e';ctx.fillRect(-24,-56,47,5)
    for(const dx of [-34,36]){
     ctx.fillStyle=outline;ctx.beginPath();ctx.arc(dx,-12,15,0,tau);ctx.fill()
     ctx.fillStyle='#b6cada';ctx.fillRect(dx-6,-18,12,12)
     ctx.fillStyle='#5f7489';ctx.fillRect(dx-2+round(sin(x*.073)*4),-14+round(cos(x*.073)*4),4,4)
    }
    ctx.restore()
   }})
   for(const [i,sx,sy] of [[0,612,567],[1,1227,523]])layers.push({y:sy,paint(){
    shade(sx,sy,18,5);ctx.fillStyle='#193849';ctx.fillRect(sx-8,sy-17,16,16)
    ctx.fillStyle='#57c4d5';ctx.fillRect(sx-6,sy-15,12,4)
    for(let j=0;j<86;j++){
     const u=(time*1.12+j*.113)%1,theta=1.55+1.34*sin(time*1.05-u+i*3.2)+sin(j*37)*.095
     const range=255+sin(j*13)*28
     const dx=round(sx+cos(theta)*u*range),dy=round(sy+sin(theta)*u*range*.22-15*(1-u)-u*(1-u)*472)
     ctx.fillStyle=j%3?'#e0ffffbd':'#83d9fa9c';ctx.fillRect(dx,dy,j%3?4:6,u>.91?2:5)
    }
   }})
  }
  function drillProps(state){
   if(state.prop)cornerProps(state.prop)
   if(state.target||state.prop?.target)targetBoard()
   if(state.sprinkler)groundCare(state.coach)
   if(state.net)layers.push({y:430,paint(){
    ctx.strokeStyle='rgba(250,255,252,.83)';ctx.lineWidth=2.6
    for(let j=-2;j<=2;j++){
     const x=1530+j*13
     ctx.beginPath();ctx.moveTo(x,275)
     ctx.quadraticCurveTo(x+state.net*27,327,x,392);ctx.stroke()
    }
   }})
   for(const cone of state.cones||[])trainingCone(cone)
   for(const bag of state.cases||[])equipment(...bag)
   if(options.packing){
    const u=(time%16)/16
    const helper=WorldTraining.travel([678,362],[911,325],.5-.5*cos(tau*u))
    helper.h=98
    if(u>.5)WorldTraining.reverseStep(helper)
    helper.bag=1
    const staff=crowd[0]??={kind:'staff',seed:71642}
    athlete(staff,helper)
    equipment(helper.x-37,helper.y-.5,1,0)
   }
   if(drill==='press'){
    for(const [x,y] of [[470,486],[1272,461],[1288,777],[457,799]]){
     shade(x,y+3,21,6)
     ctx.fillStyle='#b87313';ctx.fillRect(x-18,y-3,36,8)
     ctx.fillStyle='#ffe454';ctx.fillRect(x-14,y-6,28,7)
     ctx.fillStyle='#fffbb9';ctx.fillRect(x-6,y-9,12,4)
    }
   }
  }
  function train(){
   const state=practice(time)
   const coach=first('coach'),taker=players[0]
   for(const a of players)a.aside=null
   if(taker)taker.aside=state.anecdote?'감독님, 두 번째 건 바람이었어요.':null
   if(coach)coach.aside=state.anecdote?'저 콘, 오늘 세 번째 옮긴 거야.':null
   if(state.story)players[state.story.id].aside=state.story.line
   drillProps(state)
   state.players.forEach((p,i)=>athlete(players[i],p))
   athlete(first('keeper'),state.keeper)
   athlete(coach||first('grounds'),state.coach)
   if(state.ball)ball(...state.ball)
   // Arrivals head down the path once, greeting the coach on their way.
   if(time<10){
    const a=time<4?WorldTraining.travel([285,950],[213,855],time/4):
     WorldTraining.travel([213,855],[-98,805],clamp((time-5)/5))
    a.h=185
    if(time>3.82&&time<5){a.mode='wave';a.phase=time;a.glance=true}
    athlete(first('arrival'),a,clamp((a.x+40)/80))
   }
   person(first('doctor'),958,276,102,1,'idle',time*.65)
   person(first('patient'),1056,284,101,-1,'seat',time*.4)
   if(first('slalom')){
    const t=time%6,reverse=t>=3
    const u=clamp((t%3)/2.66),f=reverse?1-u:u
    const p=WorldTraining.travel([1088,392],[1291,399],f,true)
    p.h=113
    if(reverse){p.face=-1;if(p.feet)for(const foot of p.feet)foot.x*=-1}
    p.y+=sin(ease(f)*tau*2)*11
    athlete(first('slalom'),p)
    const side=reverse?-1:1
    ball(p.x+side*22*(1-2*ease(clamp((t%3-2.66)/.34))),p.y+5,Math.abs(sin(f*tau*3))*4,10)
   }
   person(first('gym'),335,368,100,1,'run',time*1.55)
  }
  function umbrella(p){
   const fold=p.fold||0
   const angle=mix(mix(.39,-.57,p.umbrella),p.face*2.93,fold)
   ctx.save();ctx.translate(p.x+p.face*15*p.h/60,p.y-32*p.h/60)
   ctx.rotate(angle);ctx.scale(p.h/60,p.h/60*(1-.43*fold))
   ctx.fillStyle=outline;ctx.fillRect(-1,-42,3,41)
   ctx.fillStyle=white[1];ctx.fillRect(0,-42,1,37)
   ctx.translate(0,-36)
   ctx.scale(1-.87*fold,1+.52*fold)
   for(const border of [true,false])for(let i=-27;i<=27;i+=3){
    const d=round(Math.sqrt(1-(i/28)**2)*15),edge=round(1+1.4*cos(i*.67))
    if(border){ctx.fillStyle=outline;ctx.fillRect(i-1,-d-2,5,d+edge+4);continue}
    ctx.fillStyle=i< -15?'#183b84':i<0?'#2966d7':i<15?'#174097':'#13245a'
    ctx.fillRect(i,-d,3,d+edge+1)
    ctx.fillStyle='#789be6';ctx.fillRect(i,-d,3,1)
    ctx.fillStyle=white[2];ctx.fillRect(i,edge-1,3,2)
   }
   ctx.restore()
  }
  function coachBus({x,y,door,brake}){
   layers.push({y:532,paint(){
    ctx.save()
    ctx.translate(round(x),round(y))
    shade(385,318,300,55,.46)
    if(bus.complete&&bus.naturalWidth)ctx.drawImage(bus,0,0,715,402)
    // Slide two blue glass leaves away from the lit stairwell.
    if(door<1){
     ctx.save()
     ctx.beginPath();ctx.moveTo(348,179);ctx.lineTo(394,165);ctx.lineTo(394,336);ctx.lineTo(348,355)
     ctx.closePath();ctx.clip()
     for(const side of [-1,1]){
      const dx=round(371+side*25*door)-(side<0?24:0)
      ctx.fillStyle='#090f29';ctx.fillRect(dx,165,24,195)
      ctx.fillStyle='#0b329b';ctx.fillRect(dx+2,167,20,189)
      ctx.fillStyle='#111736';ctx.fillRect(dx+3,168,18,126)
      ctx.fillStyle='#243461';ctx.fillRect(dx+5,170,4,108)
      ctx.fillStyle='#658ce1';ctx.fillRect(dx+4,179,1,149)
      ctx.fillStyle='#97dafa';ctx.fillRect(dx+2,303-(side>0?8:0),20,9)
     }
     ctx.restore()
    }
    for(const dx of [121,260]){
     const glow=ctx.createRadialGradient(dx,352,0,dx,352,56)
     glow.addColorStop(0,'#fffde5c0');glow.addColorStop(1,'#c9eaff00')
     ctx.fillStyle=glow;ctx.fillRect(dx-56,296,112,112)
    }
    if(brake){ctx.fillStyle='#ff6044';ctx.fillRect(679,165,6,12);ctx.fillRect(679,185,6,9)}
    ctx.restore()
   }})
  }
  function rail(){
   layers.push({y:701,paint(){
    for(let x=289;x<=929;x+=128){
     shade(x,722,15,5)
     ctx.fillStyle='#101833';ctx.fillRect(x-9,716,20,7);ctx.fillRect(x-5,674,11,46)
     ctx.fillStyle='#738cba';ctx.fillRect(x-3,676,6,40)
     ctx.fillStyle='#d7ebff';ctx.fillRect(x-3,675,2,38)
     if(x===929)break
     ctx.fillStyle='#071a48';ctx.fillRect(x+4,682,121,10)
     ctx.fillStyle='#2066cb';ctx.fillRect(x+5,684,119,5)
     ctx.fillStyle='#c6e6ff';ctx.fillRect(x+5,683,119,1)
    }
   }})
  }
  function street(){
   const f=streetScene.sample(time)
   if(f.bus)coachBus(f.bus)
   rail()
   // Paint the foreground turnstiles back over anyone who has entered.
   const art=options.bridge
   if(art?.naturalWidth)layers.push({y:398,paint(){
    ctx.save();ctx.beginPath()
    for(const [x,y,w] of [[1177,357,37],[1219,356,38],[1278,356,40],[1328,357,32]]){
     ctx.moveTo(x,y);ctx.lineTo(x+w,y-5);ctx.lineTo(x+w,392);ctx.lineTo(x,401);ctx.closePath()
    }
    const sx=art.naturalWidth/1600,sy=art.naturalHeight/900
    ctx.clip();ctx.drawImage(art,1170*sx,348*sy,200*sx,55*sy,1170,348,200,55);ctx.restore()
   }})
   function drawActor(a,p){
    if(!p||!a)return
    const still=p.mode==='idle'&&!p.step&&!p.bend&&!p.front&&!p.shift&&!p.wave&&!p.glance&&!p.reach&&!p.nod&&
     !p.camera&&!p.signal&&p.umbrella==null&&a.kind!=='child'
    person(a,p.x,p.y,p.h,p.face,p.mode,p.phase,p.back,p.lift||0,p.opacity??1,still?null:p)
    if(p.umbrella!=null&&p.opacity!==0)layers.push({y:(p.gate?Math.min(p.y,495):p.y)+.2,paint(){
     ctx.save();ctx.globalAlpha=p.opacity??1;if(p.stall)behindStall();umbrella(p);ctx.restore()
    }})
   }
   f.players.forEach((p,i)=>drawActor(squad[i],p))
   f.extras.forEach((p,i)=>{
    const a=crowd[i]??={kind:i===4||i===5?'steward':'fan',seed:Math.imul(72023,i+313)>>>0}
    drawActor(a,p)
   })
   for(const kind of ['press','pub','stall','stand','parent','child'])drawActor(first(kind),f[kind])
   const lines={
    press:f.photo<4.11?'첫 장에 아이가 눈을 감았어요. 잠깐만, 딱 한 장만 더요!':'첫 장엔 아이가 눈을 감고, 두 번째엔 선수가 윙크했어요. 두 장 다 보내 줘야겠어요.',
    pub:'저 선수 다시 돌아온 거 봤어? 저건 사진에 안 찍혔잖아.',
    child:'내 머플러 보고 돌아왔어! 잠깐만, 눈 감은 건 지워 줘.',
    parent:'우리 애가 오늘 아침부터 저 머플러를 한 번도 안 놨어요.',
    player:'아까 저 꼬마랑 눈이 딱 마주쳤어요. 두 걸음이나 지나쳤는데요.'
   }
   for(const a of actors)a.aside=f.story?lines[a.kind]:null
   if(f.scarf&&first('child')&&first('parent')){
    first('child').aside='잠깐만요! 이거 날아가면 집에 못 가요. 사인 받은 쪽이 저쪽이에요.'
    first('parent').aside=options.rain?'머플러는 잡았는데 다음엔 제 우산이 날아가겠어요.':'한쪽은 제가 잡고 갈게요. 바람이 또 불면 안 되니까요.'
   }
   if(f.press.flash>0&&first('press'))layers.push({y:719,paint(){
    const {x,y,h,flash}=f.press
    ctx.save();ctx.translate(x-h*.19,y-h*.84)
    const glow=ctx.createRadialGradient(0,0,0,0,0,87)
    glow.addColorStop(0,'#fdffffef');glow.addColorStop(1,'#9ecfff00')
    ctx.globalAlpha=flash;ctx.fillStyle=glow;ctx.fillRect(-88,-88,176,176)
    ctx.fillStyle=white[3];ctx.fillRect(-26,-4,52,8);ctx.fillRect(-4,-28,8,56)
    ctx.restore()
   }})
  }
  function weather(){
   const {rain,winter}=options
   for(let i=0;i<(rain?150:winter?102:24);i++){
    const [x,y,z]=particles[i]
    if(rain){
     const dy=((y+time*(.8+z*.72))%1.08)*900,dx=x*1600-dy*.055
     ctx.strokeStyle='rgba(210,235,255,'+(.14+.35*z)+')'
     ctx.lineWidth=1.65;ctx.beginPath();ctx.moveTo(dx,dy);ctx.lineTo(dx-1,dy+9+z*15);ctx.stroke()
     if(i%6===0){
      const r=(time*.8+z)%1
      if(r<.28){
       ctx.beginPath();ctx.ellipse(80+1320*x,525+y*375,2+r*22,1+r*8,0,0,tau);ctx.stroke()
      }
     }
    }else{
     const dy=((y+time*(.05+z*.07))%1)*900
     ctx.globalAlpha=.78*sin(Math.PI*dy/900)
     ctx.fillStyle=winter?'#ffffff':z<.5?'#edff9b':'#fadd78'
     ctx.fillRect(((x+time*.033)%1)*1600+sin(time+55*z)*28,dy,3+z*4,3)
    }
   }
   ctx.globalAlpha=1
  }
  function draw(){
   layers.length=0
   for(const a of actors)a.pos=null
   ctx.clearRect(0,0,1600,900)
   ctx.imageSmoothingEnabled=false
   if(night)street()
   else train()
   layers.sort((a,b)=>a.y-b.y)
   for(const layer of layers)layer.paint()
   weather()
   place()
  }
  function loop(now){
   if(!last)last=now
   const dt=now-last
   if(dt>=1000/30-1){last=now;time+=Math.min(dt,100)/1000;draw()}
   frame=requestAnimationFrame(loop)
  }
  function run(){
   cancelAnimationFrame(frame)
   last=0
   if(!closed&&visible&&!document.hidden&&!paused)frame=requestAnimationFrame(loop)
  }
  const observer=new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;run()})
  observer.observe(canvas)
  const size=new ResizeObserver(place)
  size.observe(canvas)
  document.addEventListener('visibilitychange',run)
  bus.addEventListener('load',draw)
  if(night)options.bridge?.addEventListener('load',draw)
  return {
   snapshot(){
    if(!practice)return {time}
    const {ball,owner,receiver}=practice(time)
    if(!ball||owner!=null||!players[receiver])return {time}
    const next=practice(time+1/30).ball
    return {time,flight:{receiver:players[receiver].key,ball,velocity:next.map((v,i)=>(v-ball[i])*30)}}
   },
   faces(resolve,changed){
    const token=++revision
    function replace(a,photo){
     a.photo=photo
     a.frames?.clear()
     a.look=null
     changed(a)
    }
    for(const a of actors){
     if(a.photo)replace(a,null)
     const data=resolve(a)
     if(!data)continue
     const img=new Image()
     img.onload=()=>{
      if(closed||token!==revision)return
      const photo=appearance(img)
      if(!photo)return
      replace(a,photo)
      if(paused)draw()
     }
     img.src='data:image/png;base64,'+data
    }
    if(paused)draw()
   },
   pause(freeze){
    paused=freeze;draw();run()
   },
   portrait(a,box){
    const g=box.getContext('2d')
    g.clearRect(0,0,88,88);g.imageSmoothingEnabled=false
    g.drawImage(sprite(a,'idle',0,false),14,10,36,36,0,0,88,88)
   },
   destroy(){
    closed=true;run();observer.disconnect();size.disconnect()
    document.removeEventListener('visibilitychange',run)
    bus.removeEventListener('load',draw)
    if(night)options.bridge?.removeEventListener('load',draw)
   }
  }
 }
 return {mount}
})()
