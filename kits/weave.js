'use strict'
let uniformMaps=null
function prepareRelief(z){
 const w=W*z,h=H*z,area=w*h
 const light=new Float32Array(area),dx=new Float32Array(area),dy=new Float32Array(area)
 const smooth=x=>x<0?0:x>1?1:x*x*(3-2*x)
 const gauss=x=>Math.exp(-x*x)
 const curve=(a,b,x)=>smooth((x-a)/(b-a))
 let seed=98773
 function grain(){seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed/4294967296}
 const pi=Math.PI
 for(let row=0;row<h;row++){
  const y=row/z
  const up=curve(450,45,y),low=curve(510,955,y)
  let shift= Math.sin(y*.031)*1.4+Math.cos(y*.012)*.5
  for(let col=0;col<w;col++){
   const x=col/z, k=row*w+col
   const d=x-500, a=Math.abs(d), s=d<0?-1:1
   let fall=curve(190,285,a)*curve(240,426,y)
   let br=.02+.051*Math.cos(x*.015+y*.005)+.025*Math.sin(x*.04+y*.009)+.023*Math.sin(x*.072-y*.017)
   br+=.108*up-.102*low-.085*d/500-.185*fall
   br+=.09*gauss((y-222)/145)*gauss((x-370)/262)
   const edge=276-11*gauss((y-570)/175)+10*low
   br-=.26*gauss((a-edge+4)/10)*curve(362,500,y)
   br-=.23*gauss((a-edge+16)/26)*curve(416,627,y)
   br+=.15*gauss((a-edge+34)/18)*curve(437,738,y)
   br-=.70*gauss((a-272)/44)*gauss((y-361)/94)
   br-=.29*gauss((a-275)/76)*gauss((y-337)/135)
   br+=.14*gauss((a-365)/50)*gauss((y-224)/91)
   br-=.16*gauss((a-420)/19)*gauss((y-309)/90)
   br-=.36*gauss((a-(350+(y-150)*.46))/14)*gauss((y-236)/170)
   br+=.16*gauss((a-(331+(y-150)*.46))/19)*gauss((y-206)/123)
   br-=.21*gauss((Math.hypot(a*.83,(y-72))-90)/14)*gauss((y-125)/77)
   br-=.057*gauss((Math.hypot(a*.63,(y-66))-120)/15)*gauss((y-182)/73)
   const tail= (y-962)+.00029*d*d
   br-=(.14*gauss(tail/3)-.085*gauss((tail-6)/6)+.22*gauss((tail-26)/4))*low
   br-=.19*gauss((y-(438-(a-330)*.39))/7)*gauss((a-393)/120)
   light[k]=br
   dx[k]=shift*(.46+low)+.86*Math.sin(x*.063+y*.043)+.47*Math.sin(x*.079-y*.068)+.56*Math.sin(y*.1+x*.01)+1.7*low*Math.cos(x*.016+y*.03)
   dy[k]=1.14*Math.sin(x*.043+y*.01)+1.9*Math.sin(x*.017-y*.009)+1.7*Math.cos(x*.057+y*.016)*low+2.3*Math.cos(x*.022-y*.01)*low+ .66*Math.sin(x*.1+y*.04)
  }
 }
 function fold(x1,y1,x2,y2,bend,width,amp,sign=1,drape=1){
  const vx=x2-x1,vy=y2-y1,l=Math.hypot(vx,vy)
  const nx=-vy/l,ny=vx/l,pad=Math.ceil(3.8*width+Math.abs(bend))
  let x0=Math.max(0,Math.floor(Math.min(x1,x2)-pad)*z),x3=Math.min(w,Math.ceil(Math.max(x1,x2)+pad)*z)
  let y0=Math.max(0,Math.floor(Math.min(y1,y2)-pad)*z),y3=Math.min(h,Math.ceil(Math.max(y1,y2)+pad)*z)
  for(let v=y0;v<y3;v++)for(let u=x0;u<x3;u++){
   const x=u/z-x1,y=v/z-y1,t=(x*vx+y*vy)/(l*l)
   if(t<=0||t>=1)continue
   const phase=t*(1-t)*4,wt=phase*(.75+.25*phase)
   const q=((x*nx+y*ny)-bend*phase*(.92+.08*Math.cos(t*6.5)))/((.35+.65*wt)*width)
   if(Math.abs(q)>3.5)continue
   const k=v*w+u,sw=q*sign,depth=amp*wt
   const pocket=gauss(sw*1.48),crest=gauss((sw-1.07)*1.13),rim=gauss((sw+1.4)/.69)
   light[k]+=depth*(-pocket+.61*crest+.16*rim-.1*gauss(sw*.5))
   const ripple=drape*depth*width*(.52*gauss((sw-.3)/1.63)-.18*gauss((sw+1.6)))*sign
   dx[k]+=ripple*nx;dy[k]+=ripple*ny
  }
 }
 for(let side=0;side<2;side++){
  const f=(x1,y1,x2,y2,bend,width,amp,sign=1,drape=1)=>{
   const s=side?-1:1,noise=(grain()-.5)*10
   fold(side?1000-x1:x1,y1+noise,side?1000-x2:x2,y2+noise*3,bend*s+(grain()-.5)*7,width,amp,sign*s,drape)
  }
  // Shoulder roots, sleeve drape, cuff hem.
  f(166,130,304,325,21,12,.25,-1)
  f(149,155,209,406,-23,18,.32,1)
  f(116,199,116,447,-17,18,.3,1)
  f(188,144,115,391,4,11,.25,1)
  f(145,199,61,419,3,6,.29,1)
  f(181,159,184,442,-16,11,.28,-1)
  f(164,216,213,372,-12,5,.37,1)
  f(162,277,215,413,-10,8,.52,1)
  f(202,218,225,371,-6,7,.44,-1)
  f(42,373,159,424,10,4,.27,-1)
  f(187,431,222,374,4,4,.52,-1)
  f(193,447,227,413,-2,7,.46,1)
  f(132,366,217,384,6,4,.23,1)
  // Tension creases converge at the underarm.
  f(226,390,340,175,-24,13,.30,-1)
  f(218,371,272,178,-6,9,.42,-1)
  f(219,377,315,280,6,8,.48,-1)
  f(220,386,326,334,-3,4,.54,1)
  f(214,371,336,406,-14,12,.40,1)
  f(220,381,331,483,-22,14,.46,-1)
  f(218,380,290,475,-9,6,.39,1)
  f(220,368,254,554,-12,7,.46,-1)
  f(235,392,267,629,-9,13,.40,-1)
  f(236,486,331,257,5,5,.19,-1)
  f(239,520,350,389,12,10,.15,1)
  f(265,476,253,811,-17,15,.30,1)
  // Neck, chest and sides.
  f(383,54,261,219,17,10,.14,1)
  f(413,80,310,172,3,7,.19,-1)
  f(382,54,179,160,12,7,.16,-1)
  f(388,104,432,218,11,10,.12,1)
  f(446,138,341,167,-2,6,.10,1)
  f(244,556,368,676,-8,8,.13,-1)
  f(248,609,262,971,-22,15,.31,1)
  f(252,706,385,603,-21,13,.14,-1)
  f(250,683,335,769,-12,8,.2,1)
  f(236,760,426,904,-28,19,.21,1)
  f(250,833,331,939,18,10,.19,1)
  f(216,829,307,1016,-18,13,.38,1)
  f(215,923,312,819,12,12,.29,-1)
  f(226,987,260,884,1,6,.44,1)
  f(354,832,376,1025,-19,14,.19,-1)
 }
 fold(298,232,305,821,-13,25,.096,1)
 fold(593,228,546,933,22,27,.12,1)
 fold(640,236,679,733,12,30,.18,1)
 fold(374,427,313,926,19,20,.17,-1)
 fold(397,510,396,993,-14,32,.16,-1)
 fold(440,990,298,691,-19,15,.156,-1)
 fold(716,496,635,878,-23,17,.225,-1)
 fold(627,535,554,1000,8,23,.245,1)
 fold(664,734,693,1021,13,21,.25,-1)
 fold(650,928,714,793,6,8,.214,-1)
 fold(219,748,502,960,-32,11,.171,1)
 fold(740,511,532,659,-16,16,.133,-1)
 fold(452,937,638,844,16,13,.158,-1)
 fold(384,972,660,949,-15,6,.122,-1)
 fold(344,953,588,951,16,7,.142,1)
 return {z,light,dx,dy}
}
function tailor(canvas,z,id){
 const w=W*z,h=H*z
 if(!uniformMaps||uniformMaps.z!==z)uniformMaps=prepareRelief(z)
 const {light,dx,dy}=uniformMaps
 const ctx=canvas.getContext('2d',{willReadFrequently:true})
 const src=ctx.getImageData(0,0,w,h).data, dest=ctx.createImageData(w,h),dt=dest.data
 let seed=28234
 const rnd=()=>{seed=Math.imul(seed,1664525)+1013904223|0;return (seed>>>0)/4294967296}
 const isWhite=id===1
 const tau=Math.PI*2
 for(let y=10*z;y<h-10*z;y++)for(let x=10*z;x<w-10*z;x++){
  const k=y*w+x,j=k*4
  let X=x/z,Y=y/z
  const center=(1-Math.min(1,Math.abs(X-500)/280))
  const loose=Y>466?1.0:0.56
  const sx=x+z*dx[k]*loose,sy=y+z*dy[k]*(loose-.1*center)
  const l=sx|0,t=sy|0,u=sx-l,v=sy-t,offset=(t*w+l)*4
  if(!src[offset+3]&&!src[offset+7]&&!src[offset+4*w+3]&&!src[offset+4*w+7])continue
  const v1=(1-u)*(1-v),v2=u*(1-v),v3=(1-u)*v,v4=u*v
  const a=src[offset+3]*v1+src[offset+7]*v2+src[offset+w*4+3]*v3+src[offset+w*4+7]*v4
  if(a<1)continue
  dt[j+3]=a
  const U=sx/z,V=sy/z
  const meshA=Math.sin(tau*(U+V*.42)/2.52)
  const meshB=Math.cos(tau*(V-U*.23)/1.66)
  const interlace=Math.cos(tau*(U-V*.33)/3.58)
  const pore=meshA>.5&&meshB>.38?-.075:0
  const grain=(rnd()+rnd()-1)
  let stitch=.033*meshA+.027*meshB+.014*interlace+pore+.008+grain*.081
  if(Math.hypot(U-649,V-265)<49)stitch=(Math.sin(tau*(U*.58-V*.81)/1.88)*.042+grain*.057)
  const L=light[k]
  const weighted=L<0?L*1.14:L*.93
  const glint=Math.max(0,L)*Math.max(0,L)*36
  for(let n=0;n<3;n++){
   const off=offset+n
   let rgb=src[off]*v1+src[off+4]*v2+src[off+w*4]*v3+src[off+w*4+4]*v4
   const gloss=(1-rgb/255)
   const mult=Math.exp(weighted*(.48+gloss*.53))
   const matte=rgb*(mult-1)
   const texture=stitch*(29+rgb*.57)
   dt[j+n]=rgb+matte+texture+glint+Math.max(-3,L*11)*gloss+(rnd()-.5)*1.48
  }
 }
 ctx.putImageData(dest,0,0)
 return canvas
}
