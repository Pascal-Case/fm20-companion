'use strict'
async function paintMarks(assets){
 const pic=async s=>{const i=new Image();i.src=s;await i.decode();return i}
 const prepare=async(key)=>{
  const img=await pic(assets[key]),el=document.createElement('canvas')
  el.width=1600;el.height=Math.round(1600*img.naturalHeight/img.naturalWidth)
  const c=el.getContext('2d',{willReadFrequently:true})
  c.drawImage(img,0,0,el.width,el.height)
  let x0=el.width,y0=el.height,x1=0,y1=0
  const data=c.getImageData(0,0,el.width,el.height).data
  for(let j=0;j<data.length;j+=4)if(data[j+3]){
   const px=j/4%el.width,py=Math.floor(j/(4*el.width))
   x0=Math.min(x0,px);y0=Math.min(y0,py);x1=Math.max(x1,px);y1=Math.max(y1,py)
  }
  const trimmed=document.createElement('canvas')
  trimmed.width=x1-x0+1;trimmed.height=y1-y0+1
  trimmed.getContext('2d').drawImage(el,-x0,-y0)
  return trimmed
 }
 const crest=await pic(assets.crest), mono=document.createElement('canvas')
 mono.width=crest.width;mono.height=crest.height
 const g=mono.getContext('2d',{willReadFrequently:true})
 g.drawImage(crest,0,0)
 const d=g.getImageData(0,0,mono.width,mono.height)
 for(let i=0;i<d.data.length;i+=4){
  const [r,b,g]=[d.data[i],d.data[i+1],d.data[i+2]]
  const ink=1-Math.max(0,Math.min(1,(r*.26+b*.56+g*.18-93)/121))
  d.data[i]=11+124*ink;d.data[i+1]=31+202*ink;d.data[i+2]=34+172*ink
 }
 g.putImageData(d,0,0)
 return {crest,mono,nike:await prepare('nike'),samsung:await prepare('samsung'),hyWord:await prepare('hyWord'),hyEmblem:await prepare('hyEmblem'),yokohama:await prepare('yokohama')}
}
