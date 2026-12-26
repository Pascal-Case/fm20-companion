'use strict'
const fs=require('node:fs')
const path=require('node:path')
const {chromium}=require('playwright-core')
const read=file=>fs.readFileSync(path.join(__dirname,file),'utf8')
const renderer=['marks.js','surface.js','weave.js','season.js','portrait.js','shirt.js'].map(read).join('\n;\n')
const kinds=['home','away','third']
const png=data=>Buffer.from(data.split(',')[1],'base64')

async function render(year,assets,profiles,needKits=true,executablePath){
 const browser=await chromium.launch({headless:true,executablePath,timeout:30000})
 try{
  const page=await browser.newPage({offline:true,serviceWorkers:'block'})
  await page.setContent('<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; img-src data:; connect-src \'none\'">')
  await page.addScriptTag({content:renderer})
  await page.evaluate(async({year,assets})=>{
   window.marks=await paintMarks(assets)
   window.series=collection(year)
  },{year,assets})
  const kits={},faces={}
  if(needKits)for(const [i,name] of kinds.entries()){
   const result=await page.evaluate(i=>{
    const source=tailor(surface(i,2,marks,series),2,i)
    const target=document.createElement('canvas');target.width=target.height=414
    const c=target.getContext('2d');c.imageSmoothingQuality='high'
    c.drawImage(source,8,0,398,414)
    return target.toDataURL()
   },i)
   kits[name]=png(result)
  }
  for(const item of profiles){
   const data=await page.evaluate(async({data,mask,keeper,clean})=>{
    const photo=new Image()
    photo.src='data:image/png;base64,'+data
    await photo.decode()
    const output=clean?dress(photo,marks,series,keeper):portrait(photo,marks,series,mask,keeper)
    return output.toDataURL()
   },{data:item.original.toString('base64'),mask:item.mask,keeper:item.keeper,clean:item.clean})
   faces[item.id]=png(data)
  }
  return {kits,faces}
 }finally{await browser.close()}
}
module.exports={render,kinds}
