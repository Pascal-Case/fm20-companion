'use strict'
// New signings use a plain, front-facing training shirt on a neutral background.
// Follow the connected fabric from the chest, never an isolated patch in the crowd.
function shirtRegion(pixels,keeper){
 const n=621,cut=255,area=n*n
 const colors=new Uint8Array(area),queue=new Int32Array(area)
 for(let i=n*cut;i<area;i++){
  const r=pixels[4*i],g=pixels[4*i+1],b=pixels[4*i+2]
  colors[i]=keeper?g>38&&g>r*1.35&&g>b*1.03:g>9&&b>44&&b>r*1.32&&b>g*1.13&&b-r>14
 }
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
