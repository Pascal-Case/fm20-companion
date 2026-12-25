'use strict'

const WorldScene=(()=>{
 // The 1600 × 900 stage uses ground contact points. A person is assembled on a
 // 64 × 80 pixel sheet, with the feet at (32,74). Only poses are cached.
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
  const spectator=['fan','pub','stand','stall'].includes(a.kind)
  const isPlayer=['field','keeper','slalom','gym'].includes(a.kind)
  let top=isPlayer?blue:tracksuit
  if(a.kind==='keeper')top=yellow
  if(a.bib)top=bib
  if(spectator)top=jackets[(a.seed>>>6)%jackets.length]
  if(a.kind==='doctor')top=white
  if(a.kind==='steward')top=yellow
  return {skin:a.photo?.skin||complexions[(a.seed>>>4)%4],hair:a.photo?.hair||haircuts[(a.seed>>>11)%4],top,
   short:isPlayer,fan:spectator,hat:spectator&&a.seed%3===0,scarf:spectator&&a.seed%4!==3}
 }
 // Square brushes keep the same hard-edged silhouette at every joint angle.
 function sprite(a,mode,step,back){
  const key=mode+step+back
  a.frames??=new Map()
  if(a.frames.has(key))return a.frames.get(key)
  const tile=document.createElement('canvas')
  tile.width=64;tile.height=80
  const g=tile.getContext('2d')
  const {skin,hair,top,short,fan,hat,scarf}=a.look??=outfit(a)
  const walk=mode==='walk'||mode==='run'
  const kick=mode==='kick', catchBall=mode==='catch', seated=mode==='seat'
  const phase=tau*step/12
  const stride=walk?sin(phase):0
  const reach=kick||catchBall?step/10:0
  const bob=walk?round(Math.abs(stride)*(mode==='run'?3:2)):round(.7*sin(phase))
  const lean=mode==='run'?2:kick?-round(reach*3):0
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
   const travel=stride*side*(mode==='run'?10:7)
   const lifted=walk?Math.max(0,cos(phase)*side):0
   const bootX=seated?base+6:base+travel+(far?reach*15:0)
   const bootY=seated?66:71-lifted*(mode==='run'?7:4)-(far?reach*10:0)
   const kneeX=mix(base,bootX,.55)+2+lifted*3+(seated?4:0)
   const kneeY=mix(52+bob,bootY,.5)-(seated?5:0)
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
  const raised=mode==='cheer'||mode==='wave'
  function arm(side){
   const x=32+lean+side*7,y=38+bob
   const wave=(raised&&side===1)||mode==='cheer'
   const up=catchBall?reach:wave?1:0
   const swing=-stride*side
   let ex=x+side*3+swing*4,ey=y+7-up*12
   let hx=ex+swing*6+2+side*up*2,hy=ey+6-up*14
   if(mode==='run'){hx+=3;hy-=4}
   if(kick){hx+=side*6*reach;hy-=5*reach}
   if(wave){hx+=2*sin(phase);hy+=2*cos(phase)}
   if(seated){hx=x+5;hy=y+10}
   if(a.kind==='press'){hx=42;hy=31;ex+=3;ey-=2}
   if(a.kind==='arrival'&&side<0){hx=16;hy=49;ex=21;ey=43}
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
  }else{rect(31,39,2,7,white[2]);rect(35,39,2,7,white[2])}
  if(scarf){
   block(22,34,21,6,outline);rect(23,35,19,4,blue[2])
   rect(26,35,3,4,white[2]);rect(34,35,3,4,white[2]);rect(36,38,5,11,blue[2])
   rect(36,41,5,3,white[2]);rect(36,46,5,2,white[2])
  }
  // Every head shares the same pixel grid, jaw and collar as the body.
  const style=a.photo?.style||((a.seed>>>12)%3===0?'curls':'part')
  const beard=a.photo?.beard||(a.seed%5===0?'stubble':'none')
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
   for(const x of [31,39]){
    rect(x-1,23,4,1,hair[0]);rect(x,25,2,3,outline);rect(x-1,25,1,2,white[3])
   }
   rect(37,28,2,1,skin[1]);rect(34,30,5,1,outline);rect(38,29,2,1,outline)
   if(beard==='full'||beard==='stubble'){
    const tone=beard==='full'?hair[1]:skin[0]
    block(27,29,4,5,tone);rect(30,32,11,2,tone);rect(41,29,1,4,tone)
    if(beard==='full'){rect(30,31,3,2,tone);rect(32,34,8,1,hair[0])}
   }
   if(beard==='goatee')block(33,32,7,3,hair[1])
   if(['full','goatee','moustache'].includes(beard))rect(32,29,9,1,hair[1])
  }
  if(hat||a.kind==='coach'){
   block(21,13,21,8,outline);block(22,14,19,6,blue[1])
   rect(25,14,10,2,blue[2]);rect(23,19,18,2,white[3]);rect(31,16,4,3,white[3])
   if(!back)rect(33,20,13,2,outline)
  }
  g.setTransform(1,0,0,1,0,0)
  arm(-1)
  if(mode==='cheer'){
   block(15,19+bob,35,7,blue[0])
   for(let x=16;x<48;x+=4)rect(x,20+bob,4,5,x%8?white[2]:blue[2])
  }
  if(a.kind==='press'){
   block(38,26,13,10,outline);rect(48,27,5,7,tracksuit[1]);rect(52,27,2,7,outline)
   rect(39,27,5,3,white[2])
  }
  if(a.kind==='coach'){
   block(36,40,12,16,outline);rect(37,41,10,14,white[2]);rect(39,44,6,1,blue[2]);rect(39,48,4,1,tracksuit[1])
  }
  a.frames.set(key,tile)
  return tile
 }
 function mount(canvas,bus,actors,options,place){
  const ctx=canvas.getContext('2d')
  const {night,rest,away}=options
  const actorsOf=kind=>actors.filter(a=>a.kind===kind)
  const first=kind=>actors.find(a=>a.kind===kind)
  const players=actorsOf('field'),squad=actorsOf('passenger')
  const crowd=Array.from({length:45},(_,i)=>({kind:i===0||i===1?'steward':'fan',seed:Math.imul(72023,i+313)>>>0}))
  const particles=Array.from({length:152},()=>[Math.random(),Math.random(),Math.random()])
  const layers=[]
  let time=night&&options.paused?8:0,last=0,frame=0,visible=true,paused=true,closed=false,revision=0
  function shade(x,y,w,h,alpha=.3){
   ctx.fillStyle='rgba(6,14,29,'+alpha+')';ctx.beginPath();ctx.ellipse(x,y,w,h,0,0,tau);ctx.fill()
  }
  function person(a,x,y,h,facing,mode='idle',progress=0,back=false,lift=0,opacity=1){
   if(!a)return
   const s=h/60
   const step=mode==='kick'||mode==='catch'?round(10*progress):Math.floor((progress%1+1)%1*12)
   if(opacity>.6)a.pos={x,y:y-lift,h:h*1.05}
   layers.push({y,paint(){
    ctx.save()
    ctx.globalAlpha=opacity
    if(mode!=='seat')shade(x,y+1,h*.24,h*.052,.34)
    ctx.translate(round(x),round(y-lift))
    ctx.scale(facing*s,s)
    ctx.drawImage(sprite(a,mode,step,back),-32,-74)
    ctx.restore()
   }})
  }
  function ball(x,y,z,r=16){
   layers.push({y:y+3,paint(){
    shade(x,y,r*(1-z/400),r*.35)
    ctx.save();ctx.translate(x,y-z-r);ctx.rotate(time*6)
    ctx.beginPath();ctx.arc(0,0,r,0,tau);ctx.fillStyle='#fff';ctx.fill()
    ctx.strokeStyle='#11264d';ctx.lineWidth=2;ctx.stroke()
    ctx.fillStyle='#152559'
    ctx.fillRect(-.25*r,-.24*r,.5*r,.5*r)
    for(let i=0;i<5;i++){ctx.rotate(tau/5);ctx.fillRect(-r*.18,-r*.93,r*.36,r*.3)}
    ctx.restore()
   }})
  }
  // Every pass starts at the previous receiver. The keeper catches the high
  // ball and throws it back. Use the same foot targets for actors and ball.
  function train(){
   const spots=[[835,659],[540,676],[641,528],[1022,540],[1217,650],[1060,811],[650,858],[1375,746]]
   const keeper=first('keeper')
   const route=[0,1,2,3,4,5,6,1,0,3,7,4].filter(i=>players[i])
   if(keeper&&!rest&&route.length)route.push(-1)
   const cycle=time/(rest?3.8:1.85),beat=Math.floor(cycle),part=cycle-beat
   const prev=route.at(beat%route.length-1)
   const from=route[beat%route.length],to=route[(beat+1)%route.length]
   const loft=from===-1||to===-1
   const pct=clamp((part-.21)/.65)
   const kick=sin(Math.PI*clamp((part-.10)/.23))
   const jump=to===-1?ease(clamp((part-.63)/.23)):from===-1?1-ease(clamp((part-.24)/.39)):0
   const points=players.map((p,i)=>{
    p.bib=i===1||i===4||i===6
    const [x,y]=spots[i],offset=p.seed%9
    const dx=sin(time*1.3+offset),dy=sin(time*1.65+i)
    const toward=j=>j===-1||spots[j][0]>=x?1:-1
    const face=toward(i===from?to:from)
    const touch=i===from?mix(toward(prev),face,ease(clamp(part/.17))):face
    const footX=x+dx*(rest?12:33),footY=y+dy*13
    const moving=Math.abs(cos(time*1.3+offset))>.24
    const shoot=i===from&&kick>0&&route.length>1
    person(p,footX,footY,footY*.185+47,face,shoot?'kick':moving?'walk':'idle',shoot?kick:time*(rest?.6:1.35)+offset)
    return [footX+touch*27,footY,0]
   })
   person(keeper,1440+sin(time)*18,431,141,-1,jump?'catch':'idle',jump||time*.57,false,jump*22)
   if(points.length){
    const target=i=>i===-1?[1413+sin(time)*18,431,118]:points[i]
    const a=target(from),b=target(to)
    const t=1-(1-pct)*(1-.22*pct)
    ball(mix(a[0],b[0],t),mix(a[1],b[1],t),mix(a[2],b[2],t)+(loft?215:42)*t*(1-t))
   }
   const path=sin(time*.51)
   person(first('arrival'),238+path*85,838+path*25,190,cos(time*.51)>0?1:-1,'walk',time*.87)
   person(first('coach'),406,735,178,1,'idle',time*.57)
   person(first('doctor'),958,276,102,1,'idle',time*.65)
   person(first('patient'),1056,284,101,-1,'seat',time*.4)
   if(first('slalom')){
    const x=1180+sin(time*.8)*110,y=396+cos(time*3.2)*11
    person(first('slalom'),x,y,113,cos(time*.8)>0?1:-1,'run',time*1.64)
    ball(x+20*cos(time*.8),y+5,Math.abs(sin(time*6))*5,10)
   }
   person(first('gym'),335,368,100,1,'run',time*1.55)
  }
  function umbrella(x,y,size){
   ctx.save();ctx.translate(x,y);ctx.scale(size,size)
   ctx.fillStyle='#112648'
   ctx.fillRect(-1,0,3,31)
   for(let k=0;k<6;k++){
    ctx.fillStyle=k%2?'#244698':'#193470'
    ctx.beginPath();ctx.moveTo(0,-13);ctx.lineTo(-32+k*11,2);ctx.lineTo(-21+k*11,2);ctx.fill()
   }
   ctx.restore()
  }
  function street(){
   const busX=333+(away?0:520*(1-ease(clamp(time/4))))
   const busY=268-(busX-333)*.24
   const entry=!away&&time<4
   // Supporters behind the coach, plus a lane approaching the turnstiles.
   for(let i=2;i<11;i++){
    const u=(i-2)/9
    person(crowd[i],118+i*41,601-135*u,111-17*u,1,i%3===1?'wave':'idle',time*.85+i*.07)
   }
   for(let i=11;i<19;i++){
    const u=(time*.061+(i-11)/8)%1
    const x=1760-u*453,y=555-u*146+sin(i)*14
    person(crowd[i],x,y,86+26*(1-u),-1,'walk',time*1.03+i*.27,true,0,clamp((1-u)*9))
   }
   person(crowd[0],1203,469,114,-1,'idle',time*.46)
   person(crowd[1],1435,483,116,-1,'idle',time*.63)
   layers.push({y:545,paint(){
    shade(busX+342,busY+302,267,48,.36)
    if(bus.complete&&bus.naturalWidth)ctx.drawImage(bus,busX,busY,715,402)
    for(const x of [121,260]){
     const gx=busX+x,gy=busY+354
     const glow=ctx.createRadialGradient(gx,gy,0,gx,gy,48)
     glow.addColorStop(0,'#fffde5b0');glow.addColorStop(1,'#c9eaff00')
     ctx.fillStyle=glow;ctx.fillRect(gx-48,gy-48,96,96)
    }
   }})
   const lead=first('player')
   if(!entry){
    const progress=away?1:ease(clamp((time-4)/2.15))
    person(lead,704+progress*155,603+progress*72,152,1,progress<1?'walk':'wave',time*(progress<1?1.1:.57),false,0,clamp(progress*9))
    squad.forEach((a,i)=>{
     const span=Math.max(10,squad.length*1.95)
     const phase=(time-(away?0:5.95)-i*1.95)%span
     if(phase<0||phase>=9.4)return
     const v=away?1-phase/9.4:phase/9.4
     const x=704+v*595,y=603+sin(v*Math.PI)*38-166*v
     person(a,x,y,144-48*v,away?-1:1,'walk',time*1.05+i*.31,!away&&v>.48,0,clamp(Math.min(v*26,(1-v)*12)))
    })
   }
   person(first('pub'),273,757,161,1,'wave',time*.65)
   person(first('press'),1098,570,127,-1,'idle',time*.82)
   person(first('stall'),1134,884,152,1,'idle',time*.53)
   person(first('stand'),985,768,159,-1,'cheer',time*.86)
   for(let i=19;i<31;i++){
    const x=68+(i-19)*86,y=750+sin(i*2.1)*23
    if(i===21||i===22||i>=28)continue
    person(crowd[i],x,y,133+(i%3)*8,i<25?1:-1,i%3===0?'cheer':'wave',time*(.48+i%4*.12)+i*.57,true)
   }
   for(let i=31;i<37;i++){
    const u=(time*.047+(i-31)/6)%1
    const x=-100+1180*u,y=907+sin(u*tau+i)*15
    const alpha=clamp((1-u)*10)*clamp(u*10)
    person(crowd[i],x,y,140+8*(i%3),1,'walk',time*.91+i*.31,false,0,alpha)
    if(options.rain&&i%4===0)layers.push({y:y+1,paint(){ctx.globalAlpha=alpha;umbrella(x,y-155,2.1);ctx.globalAlpha=1}})
   }
   person(crowd[41],1488,880,159,-1,'idle',time*.51)
   if(first('press')&&Math.floor(time*3)%19===0){
    layers.push({y:571,paint(){
     ctx.fillStyle='#fff9d9c2';ctx.fillRect(1045,474,16,6);ctx.fillRect(1050,469,6,16)
    }})
   }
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
  return {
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
   }
  }
 }
 return {mount}
})()
