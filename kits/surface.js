'use strict'
const initial=[
 {body:'#104dcc',dark:'#062c94',side:'#0b3cb4',low:'#032374',line:'#74aeff',ink:'#f6f8ff',rib:'#f7f9ff',trim:'#1041bc',alt:'#d32742',tag:'#c8d3ee'},
 {body:'#eee7d7',dark:'#131e39',side:'#e4dece',low:'#071228',line:'#bc955a',ink:'#101f3d',rib:'#172542',trim:'#bd9c5c',alt:'#ebe5d6',tag:'#d2ab70'},
 {body:'#18222b',dark:'#101622',side:'#0a151c',low:'#090e14',line:'#62dec6',ink:'#8bf0d2',rib:'#0a111a',trim:'#80edd1',alt:'#225955',tag:'#95e6d2'}
]
const W=1000,H=1040
const left='M500 48 Q444 52 405 52 C365 66 292 87 226 108 Q169 124 150 148 C108 200 81 310 34 390 Q95 429 192 452 Q203 425 222 382 C231 447 230 501 237 551 C241 608 226 717 227 767 C228 830 217 919 216 963 Q300 989 500 988'
const right='Q700 989 784 963 C783 919 772 830 773 767 C774 717 759 608 763 551 C770 501 769 447 778 382 Q797 425 808 452 Q905 429 966 390 C919 310 892 200 850 148 Q831 124 774 108 C708 87 635 66 595 52 Q556 52 500 48 Z'
const outline=left+' '+right
const raglan='M395 56 C357 116 284 143 250 217 C232 254 230 313 222 382'
const arm='M222 382 C228 311 207 184 161 137'
const bottom='M216 944 Q300 970 500 969 Q700 970 784 944'
const cuff='M40 359 Q107 399 207 421'
function surface(id,z,marks,series){
 const {palette,season,sponsor,offset}=series
 const p=palette[id],c=document.createElement('canvas')
 c.width=W*z;c.height=H*z
 const g=c.getContext('2d',{willReadFrequently:true});g.scale(z,z)
 const save=f=>{g.save();f();g.restore()}
 const path=(d,color)=>{g.fillStyle=color;g.fill(typeof d==='string'?new Path2D(d):d)}
 const rect=(x,y,w,h,color)=>{g.fillStyle=color;g.fillRect(x,y,w,h)}
 const stroke=(d,color,width=1,dash=[])=>{g.strokeStyle=color;g.lineWidth=width;g.setLineDash(dash);g.stroke(typeof d==='string'?new Path2D(d):d);g.setLineDash([])}
 function clip(d,func){save(()=>{g.clip(new Path2D(d));func()})}
 function circ(x,y,r,col){g.fillStyle=col;g.beginPath();g.arc(x,y,r,0,Math.PI*2);g.fill()}
 function grad(x,y,u,v,colors){
  const gr=g.createLinearGradient(x,y,u,v);colors.forEach((col,i)=>gr.addColorStop(i/(colors.length-1),col));return gr
 }
 function repeat(f){save(f);save(()=>{g.translate(1000,0);g.scale(-1,1);f()})}
 function label(s,x,y,sz,col,space=0,wt=700,face='Arial'){
  g.textAlign='center';g.fillStyle=col;g.font=wt+' '+sz+'px '+face
  g.letterSpacing=space+'px';g.fillText(s,x,y);g.letterSpacing='0px'
 }
 function sew(d,w=1.15,opacity=1){
  save(()=>{
   g.globalAlpha=opacity
   stroke(d,'rgba(0,0,12,.14)',w*4)
   stroke(d,'rgba(0,0,12,.28)',w*1.4)
   g.translate(0,w*1.5)
   stroke(d,'rgba(255,255,255,.31)',w*.85,[2.3*w,1.35*w])
   g.translate(0,-3*w);stroke(d,'rgba(255,255,255,.29)',w*.65,[1.9*w,1.75*w])
  })
 }
 function stamp(key,x,y,w,h,col,depth=.55){
  let m=marks[key],t=document.createElement('canvas')
  t.width=Math.ceil(w*z*1.65);t.height=Math.ceil(h*z*1.65)
  const ctx=t.getContext('2d')
  ctx.drawImage(m,0,0,t.width,t.height)
  if(col){
   ctx.globalCompositeOperation='source-in'
   ctx.fillStyle=col;ctx.fillRect(0,0,t.width,t.height)
  }
  save(()=>{
   if(depth>0){
    g.shadowColor='#0006';g.shadowOffsetX=0.35*z;g.shadowOffsetY=depth*z;g.shadowBlur=.95*z
   }
   g.drawImage(t,x-w/2,y-h/2,w,h)
  })
 }
 function foldStripe(){
  const sash=offset%2?'M190 -10 L841 1095':'M810 -10 L159 1095'
  stroke(sash,p.dark,132)
  stroke(sash,p.line,125)
  stroke(sash,p.dark,118)
  stroke(sash,p.line,78)
  stroke(sash,p.body,72)
  stroke(sash,p.dark,61)
  stroke(sash,p.line,48)
  stroke(sash,p.dark,43)
  stroke(sash,'#f0daab44',1.8)
 }
 function knit(){
  if(id===0){
   if(offset%5)return fabric(g,p,series)
   for(let i=-36;i<60;i++){
    const x=i*22
    stroke('M'+x+' 9 l-205 1060','#001c741c',6)
    stroke('M'+(x+4)+' 9 l-205 1060','#afdfff23',.9)
   }
   for(let j=-1;j<10;j++) for(let k=-2;k<6;k++){
    const ox=500+k*155+(j%2)*77.5,oy=j*129-17
    save(()=>{
     g.translate(ox,oy)
     const pts=[[-21,0],[21,0],[0,28],[-55,56],[-18,56],[18,56],[55,56],[-39,90],[0,90],[39,90]]
     const lines=[[0,1],[0,2],[1,2],[0,3],[1,6],[2,4],[2,5],[3,4],[4,5],[5,6],[3,7],[4,7],[4,8],[5,8],[5,9],[6,9],[7,8],[8,9]]
     for(const [a,b] of lines)stroke('M'+pts[a].join(' ')+'L'+pts[b].join(' '),'#92bfff46',1.05)
     for(let [x,y] of pts){circ(x,y,3.7,'#143f9f7a');circ(x,y-.5,2.9,'#8abadf9e')}
    })
   }
  }else if(id===1){
   for(let i=-5;i<98;i++){
    let s='M-10 '+(i*12)
    for(let j=0;j<18;j++)s+=' l30 23 l30 -23'
    stroke(s,'#af93611a',3.5)
    stroke(s,'#ffffff50',1.2)
   }
   save(()=>{
    const m=new Path2D()
    m.rect(0,0,W,H);m.roundRect(272,361,456,106,5);g.clip(m,'evenodd')
    foldStripe()
   })
  }else{
   for(let i=-36;i<121;i++){
    const x=i*12
    stroke('M'+x+' 0 l-370 530 l370 530','#798b9823',1)
    stroke('M'+x+' 0 l370 530 l-370 530','#6675881d',1)
   }
   for(const min of offset?Array.from({length:6+offset%5},(_,j)=>(j+1)*90/(7+offset%5)):[3,11,21,44,46,56,72,82]){
    const x=226+548*min/90
    for(const [top,end] of [[16,355],[469,1002]]){
     const d='M'+x+' '+top+' V'+end
     stroke(d,'#7fffff15',6)
     stroke(d,offset?p.line:'#65e5c8c8',1.95)
     stroke(d,'#b9f9e27d',.75,[17,4])
    }
   }
  }
 }
 function details(){
  const shoulder=raglan+' L200 455 L20 421 L80 40 Z'
  repeat(()=>{
   if(id!==1){
    path(shoulder,grad(112,200,276,288,[p.dark,p.side,p.side,p.body]))
    clip(shoulder,()=>{
     for(let i=-90;i<300;i++){
      const x=i*4.5
      stroke('M'+x+' 0 l-132 209 l60 265',id===0?'#92c9ff1f':'#3c545455',1.65)
     }
    })
    stroke(raglan+' ','#05081866',4)
    stroke(raglan,id===0?'#8ebafa':offset?p.line:'#75d6bc',id===0?2:1.7)
   }
   else{
    const d=arm+' L50 44 H6 V460 L222 480Z'
    path(d,p.body)
    clip(d,()=>{for(let i=-30;i<110;i++)stroke('M'+(i*6)+' 0 l-250 480','#aa8c5329',1)})
    sew(arm,1.15,.82)
   }
   if(id!==1){
    save(()=>{g.translate(4,2);sew(raglan,.92,.70)})
   }
   const trim='M207 372 Q256 437 256 557 L230 992 L202 992 L206 449 Z'
   path(trim,id===2?'#142c2e':id===0?'#083790':'#d6cdb9')
   clip(trim,()=>{
    for(let y=376;y<980;y+=4.5)for(let x=220;x<264;x+=4.5)circ(x+Math.round(y/4.5)%2*2,y,1.1,'#020e1e55')
   })
   stroke('M213 370 Q256 437 256 557 L230 992',id===1?p.line:id===2?(offset?p.line:'#4ac6a9'):'#729cf7',2)
   stroke('M212 380 Q247 432 250 557 L224 992','#080d2944',2)
   const band=cuff+' L223 492 L17 450 Z'
   path(band,p.rib)
   clip(band,()=>{
    for(let x=0;x<320;x+=2.4)stroke('M'+x+' 314 l-75 185','#040e1c26',.84)
    save(()=>{g.translate(0,7);stroke(cuff,p.trim,4);g.translate(0,5);stroke(cuff,p.alt,2.6)})
    if(id===2){save(()=>{g.translate(0,26);stroke(cuff,p.trim,4.2)})}
   })
   sew(cuff,1.1,.95)
   save(()=>{g.translate(0,29);sew(cuff,.8,.56)})
   const edge='M35 389 Q95 428 192 451'
   stroke(edge,'#02040d55',3)
   stroke('M70 351 Q127 383 186 399','#0a1d3a14',2.5)
  })
  save(()=>{g.translate(851,315);g.rotate(-.381)
   stamp('hyEmblem',0,-8,66,33,p.ink)
   stamp('hyWord',0,18,91,12.2,p.ink)
  })
 }
 function collar(){
  const hole='M388 59 Q434 41 500 48 Q566 41 612 59 Q606 136 500 177 Q394 136 388 59Z'
  const back='M391 56 Q427 41 500 43 Q573 41 609 56 L600 78 Q500 63 400 78Z'
  path(hole,grad(500,45,500,166,[p.low,p.dark,id===1?'#2b3a56':p.side,p.dark]))
  path(back,p.rib)
  clip(back,()=>{
   for(let i=384;i<=615;i+=2.25)stroke('M'+i+' 40 v42','#11162038',.8)
   stroke('M389 66 Q500 52 611 66',p.trim,3)
   stroke('M389 71 Q500 57 611 71',p.alt,1.7)
  })
  sew('M399 78 Q500 63 601 78',1.1)
  stamp('nike',500,94,33,11.76,'#f7f7f0',0)
  label('CHELSEA FC',500,113,10,'#f6f5e8',1.4)
  label(season+'     •     M',500,125,6.8,'#f6f5e8',.4)
  if(id===1){
   path('M480 155L520 155L518 223L482 223Z',p.body)
   sew('M480 156L482 223L518 223L520 156',1)
   circ(500,200,7,p.dark);circ(500,199,5.6,'#e0d8be');circ(498.4,199,1,p.dark);circ(501.6,199,1,p.dark)
   path('M410 84 L490 153 L500 185 L510 153 L590 84 L540 132 L500 165 L460 132Z',p.body)
   repeat(()=>{
    const f='M395 51 C370 63 337 96 340 122 L411 209 Q434 139 500 160 C448 146 392 91 395 51Z'
    save(()=>{g.shadowBlur=z*7;g.shadowOffsetY=6*z;g.shadowColor='#07112299';path(f,p.dark)})
    path(f,grad(361,82,414,193,['#0a172e','#223451','#101c38']))
    clip(f,()=>{
     for(let i=231;i<521;i+=2.5)stroke('M'+i+' 58 l145 174','#acbadb25',.8)
    })
    stroke('M344 115 L410 195 Q436 135 480 154',p.line,4)
    stroke('M345 110 L410 186 Q436 135 474 153','#f4e6c5',1.35)
    sew('M396 53 Q385 101 475 153',.8,.7)
   })
  }else{
   const rim=id===0?'M392 55 C390 109 440 144 500 163 C560 144 610 109 608 55':'M392 55 C389 118 438 154 500 154 C562 154 611 118 608 55'
   stroke(rim,'#00091d8a',29);stroke(rim,p.rib,24)
   stroke(rim,id===0?'#05113d39':'#cfd9e320',23,[.75,1.5])
   save(()=>{g.translate(0,3);stroke(rim,p.trim,3.2);g.translate(0,4);stroke(rim,p.alt,1.6)})
   if(id===0){
    path('M479 167L500 182L521 167L515 183L500 198L485 183Z',p.dark)
    sew('M477 168 L500 197 L523 168',.9)
    path('M489 171L500 177L511 171L500 187Z',p.rib)
   }
  }
 }
 function tag(){
  save(()=>{
   g.translate(688,920);g.rotate(-.075)
   rect(-36,-16,72,32,'#020a17dd')
   rect(-34,-14,68,28,'#202735')
   rect(-32,-12,64,10,'#171b24')
   label('AUTHENTIC',0,-4.2,7.2,p.tag,1.0)
   stamp('nike',-21,5,15,5.3,p.tag,0)
   label(season,11,6.5,6.8,p.tag,.65)
   rect(-32,10,64,1,p.tag)
   stroke('M-35 -15h70v30h-70z','#afbdc389',.76,[1.5,1.4])
  })
  label('DRI-FIT',303,933,10.6,id===1?'#8c7347bd':'#d1dfe2ab',1.25,700)
 }
 clip(outline,()=>{
  rect(0,0,W,H,p.body)
  knit();details()
  save(()=>{
   const d='M159 140 Q253 91 399 60'
   repeat(()=>{stroke(d,p.dark,8);stroke(d,p.trim,2.25);g.translate(0,6);sew(d,.9,.72)})
  })
  tag()
  sew(bottom,1,.86);save(()=>{g.translate(0,5);sew(bottom,.78,.68)})
 })
 stroke(outline,'#03112a5e',1.8)
 collar()
 stamp('nike',349,265,103,36.7,p.ink,1.5)
 const badgeX=649,badgeY=265,badgeR=48.4
 save(()=>{
  g.shadowBlur=2.6*z;g.shadowOffsetY=1.8*z;g.shadowColor='#040b2380'
  circ(badgeX,badgeY,badgeR+2,id===2?p.ink:'#f8f4e7')
 })
 circ(badgeX,badgeY,badgeR+.6,id===2?p.dark:'#caa557')
 stamp(id===2?'mono':'crest',badgeX,badgeY,badgeR*2,badgeR*2,null,0)
 const stitch=new Path2D();stitch.arc(badgeX,badgeY,badgeR+1,0,2*Math.PI)
 stroke(stitch,'#06122477',1,[1.35,1.35])
 stamp(sponsor,500,414,394,sponsor==='samsung'?394*1080/7051.4024:56.1,p.ink,1.25)
 return c
}
