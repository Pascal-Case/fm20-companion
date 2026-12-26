'use strict'
// All coordinates refer to the untouched source. Never key clothing by the player's name.
function portrait(image,marks,series,points,keeper){
 const n=621
 if(image.width!==n||image.height!==n||points?.length<19)throw Error('프로필 규격 또는 마스크 확인 필요')
 const sheet=(w=n,h=n)=>{const c=document.createElement('canvas');c.width=w;c.height=h;return c}
 const canvas=sheet(),ctx=canvas.getContext('2d',{willReadFrequently:true})
 ctx.drawImage(image,0,0)
 const [l,ly,a,ay,c,cy,b,by,r,ry,lb,rb,sx,sy,width,angle,oldL,oldR,oldY,hand,ribPaths]=points
 const mask=sheet().getContext('2d')
 mask.fillStyle='white'
 const mid=keeper?cy-12:cy-35
 const last=hand===1?'L225 620 L286 562 L355 560 L341 620':
  hand===2?'L191 620 L183 537 L287 518 L358 566 L365 620':
  hand===3?'L248 620 L260 533 L295 506 L393 582 L405 620':''
 const top='M'+l+' '+ly+' L'+a+' '+ay+' Q'+((a+c)/2-20)+' '+(mid+15)+' '+c+' '+mid+
    ' Q'+(b+5)+' '+(mid+5)+' '+b+' '+by+' L'+r+' '+ry
 mask.fill(new Path2D(top+' L'+rb+' 622 L'+lb+' 622 Z'))
 if(last){mask.globalCompositeOperation='destination-out';mask.fill(new Path2D('M140 622 '+last+' L430 622Z'))}
 const allowed=mask.getImageData(0,0,n,n).data
 const src=ctx.getImageData(0,0,n,n).data
 const out=ctx.getImageData(0,0,n,n),dst=out.data
 const ink=sheet(850,150).getContext('2d'),sh=series.sponsor==='samsung'?130:121
 ink.drawImage(marks[series.sponsor],0,0,850,sh)
 const logo=ink.getImageData(0,0,850,150).data
 const pattern=sheet(),g=pattern.getContext('2d')
 g.scale(.8,.8)
 const home=series.palette[0],phase=series.offset
 if(phase%5)fabric(g,home,series)
 else {
  for(let y=-1;y<8;y++)for(let x=-1;x<7;x++){
   const pos=[[42,2],[80,2],[61,25],[12,52],[45,52],[77,52],[110,52],[26,82],[61,82],[96,82]]
   g.save();g.translate(x*155+y%2*77,y*129)
   g.lineWidth=1.4
   g.strokeStyle='rgba(175,219,255,.3)'
   g.fillStyle='rgba(185,224,255,.62)'
   for(const [i,j] of [[0,1],[0,2],[1,2],[0,3],[1,6],[2,4],[2,5],[5,6],[3,4],[4,5],[3,7],[4,7],[4,8],[5,8],[5,9],[6,9],[7,8],[8,9]]){
    g.beginPath();g.moveTo(...pos[i]);g.lineTo(...pos[j]);g.stroke()
   }
   for(const [px,py] of pos){g.beginPath();g.arc(px,py,3.2,0,Math.PI*2);g.fill()}
   g.restore()
  }
 }
 const texture=g.getImageData(0,0,n,n).data
 const rgb=hex=>[1,3,5].map(k=>parseInt(hex.slice(k,k+2),16))
 const rib=rgb(home.rib),trim=rgb(home.trim),alt=rgb(home.alt),dye=rgb(home.body)
 const slope=angle*Math.PI/180,cs=Math.cos(slope),sn=Math.sin(slope)
 const blue=i=>keeper?src[i+1]>src[i]*1.35&&src[i+1]>src[i+2]*1.03:
  src[i+2]>src[i]*1.32&&src[i+2]>src[i+1]*1.13&&src[i+2]-src[i]>10
 const limit=v=>Math.min(1,Math.max(0,v))
 const cuffs=[]
 // Find the white/cyan knit within the calibrated collar, excluding skin and facial hair.
 for(let x=Math.max(1,a);!ribPaths&&x<Math.min(b+12,n);x++){
  const edge=x<c?ay+(cy-ay)*Math.pow(Math.max(0,(x-a)/(c-a)),.55):
    by+(cy-by)*Math.pow(Math.max(0,(b-x)/(b-c)),.5)
  const stripe=[]
  for(let y=Math.max(0,Math.round(edge-52),x<c?ay-5:by-6);y<Math.min(cy+12,edge+41);y++){
   const i=(y*n+x)*4
   if(!keeper&&src[i+2]>110&&src[i+2]>src[i]*.98&&src[i+1]>src[i+2]*.72&&src[i]>src[i+2]*.38&&
       src[i+2]>src[i+1]*.97&&src[i+1]>src[i]*.98)stripe.push(y)
  }
  if(stripe.length>=3&&stripe.at(-1)-stripe[0]<54)cuffs[x]=[stripe[0],stripe.at(-1)]
 }
 for(let y=Math.max(0,Math.min(ay,by,ly,ry)-50);y<n;y++)for(let x=0;x<n;x++){
  const i=4*(y*n+x)
  if(cuffs[x]&&y>=cuffs[x][0]&&y<=cuffs[x][1]&&src[i+2]>src[i]&&src[i+2]>src[i+1]*.95){
   const [top,bottom]=cuffs[x],v=(y-top)/(1+bottom-top)
   const col=v<.47||v>.88?rib:v<.61?trim:v<.74?rib:alt
   const light=(.58+.45*src[i+2]/255)+.035*Math.cos((x+y*.37)*2.6)
   for(let k=0;k<3;k++)dst[i+k]=col[k]*light
   continue
  }
  if(!allowed[i+3])continue
  const x0=x-sx,y0=y-sy
  const u=cs*x0+sn*y0+1.1*Math.sin(y*.04+x*.07)
  const v=cs*y0-sn*x0-u*u*.000115+1.9*Math.sin(x*.025+y*.009)+.45*Math.cos(x*.065)
  const ox=Math.floor(425+850*u/width),oy=Math.floor(sh/2+850*v/width)
  let ref=i
  if(x>=oldL&&x<oldR&&y>=oldY&&src[i+2]>src[i]*.95&&src[i+2]>src[i+1]*.96&&src[i]>.28*src[i+2]){
   for(let back=oldY-4;back>oldY-28;back--){
    const k=(n*(back-(y-oldY)%16)+x)*4
    if(blue(k)){ref=k;break}
   }
  }
  if(!blue(ref))continue
  const px=(Math.round(u+10000)+n)%n,py=Math.round(v+10000)%n
  const shape=texture[(py*n+px)*4+3]/255
  let coverage=0
  if(ox>=0&&ox<849&&oy>=0&&oy<sh){
   const fx=425+850*u/width-ox,fy=sh/2+850*v/width-oy,j=(oy*850+ox)*4+3
   coverage=((1-fy)*(logo[j]*(1-fx)+logo[j+4]*fx)+fy*(logo[j+3400]*(1-fx)+logo[j+3404]*fx))/255
  }
  const factor=limit((src[ref+1]*.32+src[ref+2]*.68)/122)
  let base=[src[ref]*.86,src[ref+1]+10*factor,src[ref+2]*1.05+11*factor]
  if(keeper){
   const k=src[ref+1]
   base=phase%2?[.35*k,.64*k,1.06*k]:[.19*k,1.03*k,.90*k]
  }else if(phase){
   base=base.map((val,k)=>val*(.63+.37*dye[k]/[16,77,204][k]))
  }
  for(let m=0;m<3;m++){
   const value=base[m]+shape*factor*(phase%5?-52:[76,59,38][m])
   const printed=170+factor*72+m*3
   dst[i+m]=value*(1-coverage)+printed*coverage
  }
 }
 ctx.putImageData(out,0,0)
 if(ribPaths){
  ctx.save()
  ctx.clip(new Path2D(ribPaths.edge))
  ctx.fillStyle=home.rib;ctx.fillRect(0,0,n,n)
  for(const [path,color,weight,dash] of [[ribPaths.stripe,'#8299b855',32,[.8,1.5]],
   [ribPaths.stripe,home.trim,3.4,[]],[ribPaths.accent,home.alt,2,[]]]){
   ctx.setLineDash(dash);ctx.lineWidth=weight;ctx.strokeStyle=color;ctx.stroke(new Path2D(path))
  }
  ctx.restore()
 }
 return canvas
}
