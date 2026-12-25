'use strict'
const deal={club:630,first:2117,seasons:7}
function seasonOf(iso){
 const date=new Date(iso+'T00:00:00Z')
 if(!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==iso)throw Error('게임 날짜 확인 필요')
 return date.getUTCFullYear()-Number(date.getUTCMonth()<6)
}
function sponsorOf(year){
 if(!Number.isInteger(year)||year<deal.first||year>2500)throw Error('지원하지 않는 시즌')
 return year-deal.first<deal.seasons?'samsung':'yokohama'
}
function collection(year){
 const offset=year-deal.first
 const palette=initial.map(p=>({...p}))
 const cycle=offset%6
 if(offset){
  const [body,side,dark,trim,alt]=[
   ['#154dcc','#063389','#022777','#1c45b4','#cd2841'],
   ['#114cba','#082b7c','#09255e','#e0b65e','#062460'],
   ['#033fc1','#104ed7','#102c75','#e43f43','#113f9f'],
   ['#1554ca','#132f86','#051736','#99cef5','#ffffff'],
   ['#1036a3','#0f2685','#071f69','#f9eede','#d5ad70'],
   ['#1753c3','#0c3e9a','#142862','#143d9c','#68c4f7']
  ][cycle]
  Object.assign(palette[0],{body,side,dark,trim,alt,rib:cycle%3===1?'#071f56':'#f7f9ff'})
  const away=palette[1],third=palette[2]
  away.body=['#f6f3e9','#ddecff','#fff4da','#eef3f3','#f8eebc','#e1ebfa'][cycle]
  away.line=['#c59046','#3680da','#a43726','#6199bd','#d68635','#5d7aa7'][cycle]
  away.trim=away.line
  third.trim=third.ink=third.line=['#a7eedb','#ffb091','#b4c7ff','#ffec75','#8fe3fb','#e0b3fe'][cycle]
  third.body=['#151f28','#301b29','#201e37','#1b2922','#071833','#2c193e'][cycle]
 }
 return {year,offset,cycle,palette,sponsor:sponsorOf(year),season:year+' / '+String(year+1).slice(-2)}
}
function fabric(g,p,series){
 const step=series.offset%5
 g.save()
 g.globalAlpha=.38
 g.fillStyle=p.dark;g.strokeStyle=p.line;g.lineWidth=1.5
 if(step===1){
  for(let x=190;x<822;x+=70)g.fillRect(x,0,26,1040)
 }else if(step===2){
  for(let y=-130;y<1200;y+=53){
   g.beginPath();g.moveTo(100,y);g.lineTo(500,y+150);g.lineTo(900,y);g.stroke()
  }
 }else if(step===3){
  g.translate(500,0);g.rotate(.36)
  for(let x=-420;x<950;x+=44)g.fillRect(x,0,9,1200)
 }else if(step===4){
  for(let y=0;y<1040;y+=48)for(let x=0;x<1000;x+=48)
   if((x+y)%96===0)g.fillRect(x,y,48,48)
 }
 g.restore()
}
if(typeof module!=='undefined')module.exports={seasonOf,sponsorOf,deal}
