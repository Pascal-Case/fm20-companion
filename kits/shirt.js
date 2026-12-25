'use strict'
// Find a continuous edge from the neck down each sleeve. A patch of crowd
// touching the jersey cannot make the outline climb back up the picture.
function trimShoulders(pixels,colors,n,cut){
 const step=new Int8Array(n*n)
 const cap=32,center=n>>1
 const contrast=(i,j)=>{
  const a=i*4,b=j*4
  return Math.max(Math.abs(pixels[a]-pixels[b]),Math.abs(pixels[a+1]-pixels[b+1]),
   Math.abs(pixels[a+2]-pixels[b+2]))
 }
 for(const dir of [-1,1]){
  const end=dir<0?0:n-1
  const score=new Int32Array(n)
  let border=0
  for(let y=cut;y<n;y++){
   // Let visible fabric run off the frame. Fade that evidence through
   // smooth areas so a distant patch of the same hue cannot lock the edge.
   const rim=y*n+end
   if(!colors[rim])border=0
   else if(contrast(rim,rim-2*n)>=10)border=cap
   else if(border)border--
   for(let x=center;;x+=dir){
    const i=y*n+x
    // Look outward and up across the contour. Favor continuous edges over
    // short highlights and discount the bright collar near the midline.
    let weight=x===end?border:0
    if(colors[i]&&x!==end){
     const signal=Math.max(0,contrast(i,i-n+dir)-6)
     weight=Math.round(Math.min(cap,signal)*Math.abs(x-center)/center)
    }
    // Step out or down. Charge for reversing direction on a taper, with
    // a stronger penalty for leaving the frame to follow an interior fold.
    const across=x===center?-1:score[x-dir]
    const turnCost=x+dir===end?2*cap:1.5*cap
    const inward=x===end?-1:score[x+dir]-turnCost
    const best=Math.max(score[x],across,inward)
    step[i]=best===score[x]?0:best===across?-1:1
    score[x]=best+weight
    if(x===end)break
   }
  }
  // End at the last supported pixel, then trim before flood fill so that
  // patches cut off from the chest cannot rejoin the shirt.
  let x=end
  while(x!==center&&score[x]===score[x-dir])x-=dir
  for(let y=n-1;y>=cut;y--){
   const row=y*n
   if(dir<0)colors.fill(0,row,row+x)
   else colors.fill(0,row+x+1,row+n)
   while(step[row+x]===-1)x-=dir
   if(step[row+x]===1)x+=dir
  }
 }
}

// Follow the connected fabric from the chest, ignoring isolated patches of color.
function shirtRegion(pixels,keeper){
 const n=621,cut=255,area=n*n
 const colors=new Uint8Array(area),queue=new Int32Array(area)
 for(let i=n*cut;i<area;i++){
  const r=pixels[4*i],g=pixels[4*i+1],b=pixels[4*i+2]
  colors[i]=keeper?g>38&&g>r*1.35&&g>b*1.03:g>9&&b>44&&b>r*1.32&&b>g*1.13&&b-r>14
 }
 trimShoulders(pixels,colors,n,cut)
 let best=0,shirt
 for(let y=470;y<=605;y+=15)for(let x=226;x<=394;x+=12){
  const seed=y*n+x
  if(!colors[seed])continue
  let count=1
  queue[0]=seed;colors[seed]=0
  const add=i=>{if(colors[i]){colors[i]=0;queue[count++]=i}}
  for(let k=0;k<count;k++){
   const i=queue[k],col=i%n
   if(col)add(i-1)
   if(col<n-1)add(i+1)
   add(i-n);add(i+n)
  }
  if(count>best){
   shirt=new Uint8Array(area)
   for(let k=0;k<count;k++)shirt[queue[k]]=1
   best=count
  }
 }
 const reject=()=>{throw Error('가슴이 가려졌거나 기본 유니폼 색상을 확인할 수 없습니다. 원본을 보관했습니다.')}
 if(best<40000)reject()
 // Locate the neck from the deepest gap between the shoulders. Ignore stray pixels.
 const column=x=>{
  for(let y=cut;y<555;y++){
   let hits=0
   for(let j=0;j<12;j++)hits+=shirt[(y+j)*n+x]
   if(hits>=10)return y
  }
  return 555
 }
 const edge=Array.from({length:n},(_,x)=>column(x))
 const median=a=>a.sort((a,b)=>a-b)[a.length>>1]
 const neck=Array.from({length:165},(_,i)=>median(edge.slice(222+i,237+i)))
 const low=neck.slice().sort((a,b)=>b-a)[10]
 if(low<305||low>494)reject()
 const gap=neck.flatMap((v,i)=>v>=low-15?[i+229]:[])
 const cx=median(gap)
 const shoulder=y=>{
  const xs=[]
  for(let x=0;x<n;x++)if(shirt[y*n+x])xs.push(x)
  if(xs.length<250)reject()
  return [xs[4],xs.at(-5)]
 }
 const [l,r]=shoulder(low+50)
 const size=Math.min(335,Math.floor((r-l)*.58),Math.floor((n-low-19)*1.68))
 const center=Math.min(r-size*.54,Math.max(l+size*.54,cx))
 const sy=Math.round(low+size*.49),badgeY=Math.round(low+size*.196)
 if(size<160)reject()
 for(const [x,y,w,h] of [[center,sy,size,.151*size],[center-size*.34,badgeY,.24*size,.1*size],
    [center+size*.34,badgeY,.223*size,.223*size]]){
  let visible=0,total=0
  for(let j=Math.round(y-h/2);j<y+h/2;j+=3)for(let k=Math.round(x-w/2);k<x+w/2;k+=3){
   total++;visible+=shirt[j*n+k]||0
  }
  if(visible<total*.92)reject()
 }
 return {shirt,center,sy,size,badgeY,low,edge}
}

function dress(image,marks,series,keeper){
 const n=621
 if(image.width!==n||image.height!==n)throw Error('신규 프로필은 621px 정사각형이어야 합니다')
 const canvas=document.createElement('canvas')
 canvas.width=canvas.height=n
 const g=canvas.getContext('2d',{willReadFrequently:true})
 g.drawImage(image,0,0)
 const src=g.getImageData(0,0,n,n)
 const {shirt,center,sy,size,badgeY,low,edge}=shirtRegion(src.data,keeper)
 // Use the same fabric and warped sponsor as the original pack. Restore every non-shirt pixel.
 const points=[0,255,0,255,310,255,620,255,620,255,0,621,center,sy,size,0,0,0,0]
 const body=portrait(image,marks,series,points,keeper)
 g.drawImage(body,0,0)
 const home=series.palette[0]
 const rib=Math.max(6,Math.round(size*.032))
 // Follow the measured collar; keep the ends tapered to avoid outlining the shoulders.
 if(!keeper)for(let x=1;x<n-1;x++){
  const fall=(low-edge[x])/size
  if(fall<-.035||fall>.19||Math.abs(x-center)>size*.32)continue
  const top=Math.round((edge[x-1]+2*edge[x]+edge[x+1])/4)
  const h=Math.max(1,Math.round(rib*Math.min(1,(.19-fall)*15)))
  g.fillStyle=home.rib;g.fillRect(x,top,1,h)
  g.fillStyle=home.trim;g.fillRect(x,top+h*.45,1,h*.21)
  g.fillStyle=home.alt;g.fillRect(x,top+h*.8,1,h*.14)
 }
 const emblem=(img,x,w,h)=>g.drawImage(img,x-w/2,badgeY-h/2,w,h)
 emblem(marks.crest,center+size*.34,size*.218,size*.218)
 g.filter='brightness(0) invert(1)'
 emblem(marks.nike,center-size*.34,size*.236,size*.087)
 g.filter='none'
 const edited=g.getImageData(0,0,n,n)
 const a=new Uint32Array(src.data.buffer),b=new Uint32Array(edited.data.buffer)
 for(let i=0;i<shirt.length;i++)if(!shirt[i])b[i]=a[i]
 g.putImageData(edited,0,0)
 return canvas
}
if(typeof module!=='undefined')module.exports={shirtRegion}
