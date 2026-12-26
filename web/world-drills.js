'use strict'

// Sample the entire drill from one clock. Positions are ground coordinates
// on the 1600 × 900 pitch. A third ball coordinate is height above the turf.
const WorldDrills=(motion=>{
 const {travel,ground,sole,kick,reverseStep,turn,ramp,unit,windowed,flight}=motion
 const {PI,sin,min,max,floor}=Math
 const names={finish:'마무리 시도',press:'압박 수비',wide:'측면 공격',corner:'코너킥 공격',
  pass:'삼각 패스',sprint:'왕복 달리기',recovery:'회복',travel:'이동 준비',rest:'휴식',warmup:'몸풀기'}
 const minimum={corner:2,finish:2,press:4,wide:3,pass:1,sprint:1,recovery:1,travel:1,rest:0,warmup:0}
 const capacity={finish:6,press:6,wide:6,corner:8,pass:8,sprint:4,recovery:6,travel:5,rest:0,warmup:5}
 const still={finish:3.4,wide:4.55,press:3.75,sprint:2.6,recovery:7.3,travel:4,rest:3.6,warmup:1.2,corner:3.7,pass:1.7}
 function schedule(slots,match=false){
  if(match||!slots.length||slots.some(n=>n===13||n===14))return 'warmup'
  for(const [code,drill] of [[302,'corner'],[208,'finish'],[203,'press'],[200,'wide']]){
   if(slots.includes(code))return drill
  }
  if(slots.every(n=>[10,11,12].includes(n)))return slots.includes(12)?'travel':slots.includes(10)?'recovery':'rest'
  if(slots.includes(212))return 'press'
  if(slots.includes(220))return 'wide'
  if(slots.some(n=>[6,7,9].includes(n)))return 'sprint'
  return slots.some(n=>![10,11,12].includes(n)&&n!=null)?'pass':'warmup'
 }
 function fit(drill,count){
  if(count>=minimum[drill])return drill
  if(drill==='travel'||drill==='recovery')return drill
  return count?'pass':'warmup'
 }
 // Rank only the roles needed by the drill. Ties keep the daily shuffle.
 function lineup(drill,pool){
  const roles={
   finish:[['ST'],['MC','AMC'],['ST','AMC','AML','AMR'],['ST','AML','AMR'],['DC','DM']],
   wide:[['AMR','AML','MR','ML'],['WBL','WBR','DL','DR'],['ST'],['DC'],['AMC','ST']],
   press:[['MC','DM'],['ML','DL'],['MR','DR'],['AMC'],['DM','DC'],['MC','DM']]
  }
  const remaining=pool.slice()
  if(drill==='corner'){
   const focus=p=>Number(p.management?.training?.focus_hint==='코너킥')
   return remaining.sort((a,b)=>focus(b)-focus(a))
  }
  const ordered=[]
  for(const positions of roles[drill]||[]){
   if(!remaining.length)break
   const rating=p=>max(...positions.map(k=>p.profile?.positions?.[k]??(p.position?.includes(k)?15:0)))
   let best=0
   for(let j=1;j<remaining.length;j++)if(rating(remaining[j])>rating(remaining[best]))best=j
   ordered.push(...remaining.splice(best,1))
  }
  return ordered.concat(remaining)
 }
 const point=(xy,face=1)=>sole(ground(...xy,face))
 const noise=(seed,i)=>{const x=sin((seed%7393+i*3.57)*13.71)*46719.97;return x-floor(x)}
 // Each group contains all three patterns, but not always in the same order.
 const variantAt=(n,seed)=>(seed%3+[0,1,2,1,0,2,0,2,1][n%9])%3
 function orient(p,face){
  if(p.face!==face)reverseStep(p)
  return p
 }
 function pivot(p,t,from,to){
  orient(p,t<0?from:to)
  turn(p,t,from,to)
 }
 // Each leg has a departure, arrival and optional curvature. Ease hips
 // over the planted foot. On a cut, eyes lead the change of heading.
 function path(t,home,legs,face=1){
  let a=home
  for(const [start,end,b,curve=0,run=true] of legs){
   const next=b[0]<a[0]?-1:1
   if(t<start){
    const p=ground(...a,face)
    if(t>start-.4)pivot(p,t-start+.14,face,next)
    return p
   }
   if(t<end)return travel(a,b,(t-start)/(end-start),run,curve)
   a=b;face=next
  }
  return ground(...a,face)
 }
 function settle(p,t){
  if(t>=0&&t<.36)p.trap=sin(t*PI/.36)
 }
 function strike(p,t,power=1){
  kick(p,t)
  if(p.mode==='kick'){
   p.power=power
   p.lean=-p.weight*1.8*power
  }
 }
 // A contact has a time, position, owner and the arc of the next flight.
 // The ball stays with one player while they open their body for a pass.
 function play(t,contacts){
  let i=0
  while(i+1<contacts.length&&contacts[i+1][0]<=t)i++
  const [a,start,who,arc=0,curve=0]=contacts[i]
  if(i===contacts.length-1)return {ball:start,owner:who}
  const [b,end,to]=contacts[i+1]
  const u=unit((t-a)/(b-a))
  const held=who===to&&who!=null
  const ball=flight(start,end,held?ramp(u,0,1):u,arc)
  ball[1]+=curve*4*u*(1-u)
  return {ball,owner:held||t===a?who:null,receiver:to}
 }
 // One clock drives glove position, ball contact, landing and distribution.
 // With no goalkeeper a small rebound board returns the shot instead.
 function goal(t,contacts,keeper,style,returnTo,receiver,ready=0){
  const start=contacts.at(-1)[0]
  if(!keeper)style=0
  const impact=start+[.73,.84,.66,.92][style],dt=t-impact
  if(style===3){
   // The keeper guesses low. The ball springs out of the side netting,
   // bounces on the grass and is stopped before the return kick.
   const pickup=[1483,449],boot=point(pickup,-1)
   const p=path(dt,[1451,437],[[-.91,-.24,[1368,476]],[.16,1.12,pickup,12],[2.26,3,[1451,437],0,false]],-1)
   if(dt>.51&&dt<2.26)pivot(p,dt-.96,1,-1)
   p.scoop=windowed(dt,-.57,-.18,.01,.39)
   p.save=windowed(dt,-.61,-.26,-.09,.19)
   p.high=0
   p.glance=dt>-.14&&dt<.02
   settle(p,dt-1.21)
   strike(p,dt-1.84)
   contacts.push([impact,[1534,451,105],null,12],[impact+.51,[1481,450,0],null,25],
    [impact+1.21,boot,'keeper'],[impact+1.84,boot,'keeper',13],[impact+3.38,returnTo,receiver])
   return {...play(t,contacts),keeper:p,impact,scored:true,net:dt>=0&&dt<.64?sin(dt*19)*(1-dt/.64):0}
  }
  const catchAt=[[1370,465],[1394,427],[1355,480]][style]
  const p=path(dt,[1451,437],[[-1.03,-.09,catchAt], [.8,1.94,[1451,437],0,false]],-1)
  orient(p,-1)
  const high=style===1,low=style===2
  p.lift=high?40*windowed(dt,-.38,0,.035,.47):0
  p.scoop=low?windowed(dt,-.31,-.05,.21,.64):0
  p.high=high?windowed(dt,-.32,-.06,.01,.41):0
  p.save=windowed(dt,-.46,-.09,.45,.78)
  p.brace=windowed(dt,-1.58,-.92,-.37,-.19)*.8
  const target=keeper?[catchAt[0]-32,catchAt[1],high?139:low?19:67]:[1400,450,35]
  const hands=keeper?[catchAt[0]-32,catchAt[1],70]:target
  const release=impact+(keeper ? .51:.08)
  const id=keeper?'keeper':'board'
  contacts.push([impact,target,id],[release,hands,id,keeper?79:22,style===1?-22:19],
   [max(ready,release+1.53),returnTo,receiver])
  const ball=play(t,contacts)
  if(ball.owner==='board')ball.owner=null
  return {...ball,keeper:keeper?p:null,target:!keeper,impact}
 }
 function finishing(t,n,seed,count,keeper){
  // The shooter runs round the outside of the queue while each waiting
  // player advances a place. Stable actor IDs travel with their portraits.
  const order=[0,2,3].filter(i=>i<count)
  const queue=[[744,617],[585,648],[433,665]]
  const id=order[n%order.length],players=Array(count)
  const serve=[638,473],link=[881,574]
  const variant=variantAt(n,seed),wall=variant===2,firstTime=variant===1
  const delay=noise(seed,n)*.31
  const shotAt=(wall?5.54:firstTime?3.12:3.76)+delay
  const receive=shotAt-(firstTime?0:wall ? .63:.91)
  const passAt=receive-(wall?1.13:firstTime?1.21:1.04)
  const spot=[1011+noise(seed,n+17)*81,wall?560:firstTime?654:607+noise(seed,n+8)*32]
  const feeder=players[1]=ground(...serve)
  const home=queue[order.length-1]
  const approach=wall?[[.63,1.99,link,-21],[3.18,receive-.09,spot,37]]:
   [[.64+delay,receive-.08,spot,firstTime?39:-44]]
  const shot=players[id]=path(t,queue[0],[...approach,
   [shotAt+.65,shotAt+2.64,[974,823],-47],
   [shotAt+2.76,11.29,home,-87]],1)
  const contacts=[[0,point(serve),1]]
  if(wall){
   const send=1.11,back=2.67
   contacts.push([send,point(serve),1,7],[2.03,point(link,-1),id],
    [back,point(link,-1),id,5],[3.36,point(serve),1])
   strike(feeder,t-send)
   if(t<3.18){
    pivot(shot,t-1.77,1,-1)
    settle(shot,t-2.03)
    strike(shot,t-back,.65)
   }
   settle(feeder,t-3.36)
  }
  strike(feeder,t-passAt)
  if(!wall||t>=3.18){
   if(t<shotAt+.64){
    if(!firstTime){
     if(t<receive+.12)pivot(shot,t-receive+.23,1,-1)
     else pivot(shot,t-receive-.24,-1,1)
     settle(shot,t-receive)
    }else shot.glance=t>receive-.84&&t<receive-.41
    strike(shot,t-shotAt,1.36)
   }
  }
  shot.wave=windowed(t,.06,.32,.52,.86)
  const end=point(spot)
  contacts.push([passAt,point(serve),1,firstTime?15:6,firstTime?24:-13])
  if(!firstTime)contacts.push([receive,point(spot,-1),id],[receive+.5, end,id])
  contacts.push([shotAt,end,id,variant===0?24:variant===1?10:5,-19])
  for(let j=1;j<order.length;j++){
   const p=players[order[(n+j)%order.length]]=path(t,queue[j],[[1.62+j*.58,3.39+j*.61,queue[j-1],9,false]])
   p.nod=windowed(t,shotAt+.41,shotAt+.58,shotAt+.69,shotAt+1.04)
  }
  if(count>4){
   const marker=players[4]=path(t,[1215,568],[[shotAt-1.86,shotAt-.31,[1198,491],8],[shotAt+.84,shotAt+2.54,[1215,568],0,false]],-1)
   orient(marker,-1)
   marker.brace=windowed(t,shotAt-1.78,shotAt-.65,shotAt+.09,shotAt+.6)
   marker.glance=t>shotAt+.15&&t<shotAt+1.36
  }
  if(count>5){
   const decoy=players[5]=path(t,[1400,806],[[1.51,shotAt+.29,[1232,694],28],[shotAt+1.6,shotAt+4.07,[1400,806],10,false]],-1)
   orient(decoy,-1)
   decoy.reach=windowed(t,1.22,1.53,1.96,2.34)
  }
  const saved=goal(t,contacts,keeper,(n+floor(seed/7))%4,point(serve),1)
  if(saved.scored)shot.wave=windowed(t,saved.impact+.14,saved.impact+.49,saved.impact+1.22,saved.impact+1.61)
  settle(feeder,t-contacts.at(-1)[0])
  return {players,...saved,variant,shooter:id,shotAt,
   story:t>saved.impact&&t<saved.impact+2.96?{id,line:saved.scored?'방금 그물 흔들리는 거 보셨죠? 경기 때도 저렇게만 들어가면 좋겠어요.':firstTime?'공이 오기 전에 구석을 골랐어요. 한 번 더 잡았으면 늦었죠.':wall?'돌려주고 뛰면 거기 다시 공이 와요. 그 맛에 하는 거죠.':'첫 터치가 조금 길었어요. 그래도 한 발 더 뻗어 봤죠.'}:null}
 }
 function wide(t,n,seed,count,keeper){
  // One player tucks inside. The other travels around the OUTSIDE of
  // that shoulder and takes the ball in stride, looking up before crossing.
  const players=Array(count)
  const variant=variantAt(n,seed)
  const header=variant===0,cutback=variant===1
  const wide=n%2,runner=1-wide
  const inside=[752,668],outside=[510,741],start=[852,488]
  const crossAt=4.54+noise(seed,n)*.39
  const meet=crossAt-.82,passAt=meet-1.27
  const cross=[cutback?1292:1215,cutback?735:781]
  const aim=header?[1174,524]:cutback?[998,537]:[1234,485]
  const receive=crossAt+(header?1.18:cutback ? .88:1.01)
  const shotAt=receive+(cutback ? .68:0)
  const winger=players[wide]=path(t,inside,[[passAt+.64,4.1,[884,626],-16],
   [4.92,8.17,outside,19,false]])
  if(t>8.17)pivot(winger,t-8.53,-1,1)
  winger.reach=windowed(t,.43,.78,1.12,1.42)
  winger.glance=t>.08&&t<.48
  strike(winger,t-passAt)
  const back=players[runner]=path(t,outside,[[.08,meet-.12,cross,67],
   [crossAt+.64,8.75,inside,-98]])
  if(t>8.75)pivot(back,t-9.03,-1,1)
  if(t<crossAt+.6){
   pivot(back,t-meet+.33,1,-1)
   settle(back,t-meet)
   strike(back,t-crossAt,1.14)
  }
  const finisher=players[2]=path(t,start,[[1.15,2.24,[786,484],4,false],
   [cutback?3:2.65,receive-.19,aim,header?-23:18],
   [shotAt+.8,9.6,start,32,false]])
  if(t>9.6)pivot(finisher,t-9.99,-1,1)
  finisher.wave=windowed(t,2.36,2.66,3.07,3.52)
  if(count>3){
   const marker=players[3]=path(t,[1031,645],[[.93,2.04,[928,685],8,false],
    [2.32,3.83,[1100,669],-25],[5.1,7.17,[1031,645],8,false]],-1)
   marker.brace=windowed(t,.84,1.6,3.72,4.9)
   marker.glance=t>1.5&&t<1.95
  }
  if(count>4){
   const other=players[4]=path(t,[601,578],[[2.77,receive+.57,[902,532],-9],[shotAt+1.27,9.51,[601,578],-23,false]])
   if(t>9.51)pivot(other,t-9.87,-1,1)
   other.reach=windowed(t,crossAt-.4,crossAt-.12,crossAt+.36,crossAt+.71)
  }
  if(count>5){
   const cover=players[5]=path(t,[1412,685],[[1.88,3.74,[1342,596],9],[6.1,8.9,[1412,685],-14,false]],-1)
   orient(cover,-1)
   cover.brace=windowed(t,3.02,3.59,4.26,4.63)
  }
  const contact=point(aim)
  if(header){
   const jump=unit((t-receive+.37)/.74)
   finisher.lift=4*jump*(1-jump)*53
   finisher.head=windowed(t,receive-.37,receive-.05,receive+.09,receive+.43)
   finisher.brace=windowed(t,receive-.65,receive-.42,receive-.38,receive-.24)
   contact[0]=aim[0]+24
   contact[2]=ground(...aim).h*.87+53
  }else{
   if(cutback)settle(finisher,t-receive)
   strike(finisher,t-shotAt,1.3)
  }
  const contacts=[[0,point(inside),wide],[passAt,point(inside),wide,10,34],
   [meet,point(cross,-1),runner],[crossAt,point(cross,-1),runner,header?96:cutback?6:19,header?25:-12]]
  if(cutback)contacts.push([receive,contact,2])
  contacts.push([shotAt,contact,2,header?14:9])
  const saved=goal(t,contacts,keeper,(n+3+floor(seed/13))%4,point(inside),runner,9.37)
  settle(back,t-contacts.at(-1)[0])
  return {players,...saved,variant,shooter:2,shotAt,
   story:t>shotAt&&t<shotAt+3.6?{id:runner,line:header?'이마 높이로만 달라고 하더니, 진짜 거기서 뛰네요!':cutback?'끝까지 들어가니까 뒤가 비더라고요. 발밑에 깔아 줬어요.':'고개 드니까 저 멀리서 손이 번쩍 보였어요.'}:null}
 }
 // In the rondo the interceptor trades places with the player who lost
 // possession. Compute the permutation once per exchange, not per frame.
 const square=[[549,494],[1202,485],[1206,757],[532,761],[978,613],[745,628]]
 function pressing(count,seed){
  const homes=square.slice(0,count)
  const inner=count===6?2:1,edge=count-inner
  if(inner===1)homes[edge]=[860,613]
  if(edge===3)homes[2]=[998,793]
  const corner=round=>(round+seed%3)%3
  function exchange(n){
   const side=corner(n)
   const last=edge===3?(side===0?1:2):[1,3,2][side]
   return [last,last===3?edge+inner-1:edge]
  }
  const layouts=[homes.map((_,i)=>i)]
  // Three different passing lanes make up one pattern. Stop at the
  // identity permutation so the table is bounded for a long stay.
  do{
   const ids=layouts.at(-1).slice(),[a,b]=exchange(layouts.length-1)
   const was=ids[a];ids[a]=ids[b];ids[b]=was
   if(layouts.length%3===0&&ids.every((id,i)=>id===i))break
   layouts.push(ids)
  }while(layouts.length<90)
  return function round(t,n){
   const ids=layouts[n%layouts.length]
   const [last,chaser]=exchange(n)
   const rest=chaser===4?5:4
   const lane=corner(n)
   const order=edge===3?(last===1?[0,2,1]:[0,1,2]):[[0,3,2,1],[0,1,2,3],[0,1,3,2]][lane]
   const cut=last===1?[841,482]:last===3?[556,632]:[857,627]
   const players=Array(count),contacts=[[0,point(homes[0]),0]]
   const release=1.1+noise(seed,n)*.34
   const tempo=1.51+noise(seed,n+80)*.24
   const loss=release+(order.length-1)*tempo
   const win=loss+(last===3 ? .43:.65),out=win+.94
   const arrive=out+(last===3 ? .66:.89)
   // Check to the ball, then recover a little space after releasing it.
   for(const [i,j] of order.entries()){
    const a=homes[j]
    const when=release+tempo*i,receive=when-.72
    const step= j===0?0:26+noise(seed,n*31+j)*39
    const facing=a[0]<800?1:-1
    const touch=[a[0]+facing*step,a[1]+(a[1]>600?-1:1)*step*.45]
    const legs=j===0?[]:[[receive-1.11,receive-.12,touch,6,false]]
    if(j===last)legs.push([out+.34,10.62,homes[chaser],last===1?-51:59])
    else if(j!==0)legs.push([when+.59,when+1.71,a,4,false])
    const p=players[ids[j]]=path(t,a,legs,facing)
    orient(p,facing)
    if(j===last&&t>10.62)orient(p,chaser===5?-1:1)
    if(j!==0){
     contacts.push([receive,point(touch,facing),ids[j]])
     settle(p,t-receive)
     p.glance=t>receive-.85&&t<receive-.42
    }
    strike(p,t-when,.84)
    contacts.push([when,point(touch,facing),ids[j],i===1&&lane===2?48:5])
   }
   const onRight=last!==3
   const hunt=onRight?[1068,596]:[679,620]
   const press=players[ids[chaser]]=path(t,homes[chaser],[
    [release-.45,release+.83,hunt,9],[loss-1.44,win-.08,cut,onRight?-24:18],
    [out+.66,10.86,homes[last],last===1?-49:57]],onRight?1:-1)
   const facing=last===3?1:-1
   if(t<out+.64){
    pivot(press,t-win-.36,onRight?1:-1,facing)
    press.brace=windowed(t,release-.71,release-.36,loss-.93,loss-.54)
    settle(press,t-win)
    strike(press,t-out,.83)
   }else if(t>10.86)orient(press,facing)
   contacts.push([win,point(cut,onRight?1:-1),ids[chaser]],
    [win+.67,point(cut,facing),ids[chaser]],[out,point(cut,facing),ids[chaser],6],[arrive,point(homes[0]),0])
   settle(players[0],t-arrive)
   if(inner===2){
    const high=rest===4
    const other=players[ids[rest]]=path(t,homes[rest],[
     [release-.36,release+.97,high?[1071,538]:[667,541],-9],
     [release+1.22,release+2.75,high?[1050,708]:[669,718],-18],
     [loss-.67,loss+.57,high?[995,585]:[674,551],9],
     [out+.3,out+1.81,homes[rest],0,false]],high?1:-1)
    orient(other,high?1:-1)
    other.brace=windowed(t,release-.45,release+.13,win+.11,out)
    other.reach=windowed(t,loss-1.24,loss-.8,loss-.47,loss-.12)
   }
   const story=t>=win&&t<win+3.34?{id:ids[chaser],line:'고개는 저쪽을 보는데 디딤발은 이쪽이더라고요. 한 발 먼저 나갔죠.'}:null
   return {players,...play(t,contacts),variant:lane,win,interceptor:ids[chaser],loser:ids[last],story}
  }
 }
 function running(t,n,seed,count){
  const players=[],cones=[]
  for(let i=0;i<count;i++){
   const row=i%2,base=[552,545+row*219]
   const paired=row+2<count
   const pair=paired&&((i>=2)!==Boolean(n%2))
   const y=base[1],limit=1288-row*32
   const u=t-row*.64-(pair?4.65:0)
   const wait=[426,y],b=[limit,y-49]
   const stride=3.52+noise(seed,n+i)*.42
   const turnAt=stride+.88
   const p=path(u,base,[[.79,turnAt,b,-7],[turnAt+.38,turnAt+4.79,paired&&!pair?wait:base,-77]])
   p.brace=windowed(u,.04,.43,.74,.89)
   p.bend=windowed(u,turnAt-.14,turnAt+.03,turnAt+.18,turnAt+.38)*.74
   if(u>turnAt+4.79)pivot(p,u-turnAt-5.08,-1,1)
   if(pair&&u<0){
    // The next runner moves up to the line once it is clear.
    const prep=path(u,wait,[[-2.9,-1.48,base,0,false]])
    Object.assign(p,prep)
   }
   if(!pair&&u>turnAt+4.93)p.drink=windowed(u,10.16,10.65,11.54,12.07)
   players.push(p)
   if(!pair)cones.push([limit+33,y-49])
  }
  return {players,cones}
 }
 // Partners have different pauses to take a drink, stretch and wait.
 // Stagger the return walks so no pair is a mirrored copy of the next.
 function recovery(t,n,seed,count){
  const players=[]
  for(let i=0;i<count;i++){
   const row=floor(i/2),mate=i%2
   const y=490+row*165+mate*47
   const a=[531+mate*141+row*43,y],b=[1065+mate*140+row*46,y-39]
   const offset=9.2*row+mate*.47+noise(seed,row)*.57
   const u=(t+offset)%periods.recovery
   const p=path(u,a,[[.15,6.82,b,17,false],[12.3,19.75,a,-14,false]])
   if(u>6.82&&u<12.3){
    if(mate)pivot(p,u-7.33,1,-1)
    else pivot(p,u-11.86,1,-1)
    p.nod=windowed(u,7.68,7.88,8.07,8.37)
    if((n+floor((t+offset)/periods.recovery)+i)%3===0)p.drink=windowed(u,8,8.52,10.27,10.84)
    else p.quad=windowed(u,7.57,8.27,10.82,11.54)
   }
   if(u>19.75){
    pivot(p,u-20.16,-1,1)
    if(u>20.75&&u<23.1){p.mode='stretch';p.phase=(u-20.75)/2.35}
   }
   if(u>3.18&&u<3.95&&!mate)p.glance=true
   players.push(p)
  }
  return {players}
 }
 function travelDay(t,n,seed,count){
  const bays=[[529,610],[793,526],[1109,472],[1038,697],[647,782]]
  const players=[],cases=[]
  for(let i=0;i<count;i++){
   const start=bays[i],home=[start[0]+(i===4?381:226),start[1]+(i%2?26:-34)]
   const delay=i*1.18+noise(seed,i)*.49
   const u=t-delay,arrive=5.17+noise(seed,i+23)*1.49
   let p
   if(!n){
    p=path(u,start,[[1.34,arrive,home,i%2?13:-14,false]])
    p.bend=windowed(u,.28,.68,.91,1.4)+windowed(u,arrive,arrive+.42,arrive+.69,arrive+1.23)
    p.bag=windowed(u,.63,1.27,arrive+.12,arrive+.61)
    p.glance=u>3.13&&u<3.89
    if(u>arrive+1.28)pivot(p,u-arrive-1.63,1,-1)
    if(i%2)p.wave=windowed(u,8.45,8.72,9.55,9.97)
    cases.push([p.x-p.h*.38,p.y-2,p.bag,i])
   }else{
    // The cases stay put. Check the labels and chat while waiting for
    // the coach, instead of pulling the same case backwards every cycle.
    const pause=[home[0]+(i===2?97:118),home[1]+(i%2?-24:29)]
    const v=t-1.51*i
    p=path(v,home,[[.8,3.12,pause,-4,false],[6.8,9.26,home,-11,false]],-1)
    if(v>3.12)pivot(p,v-3.74,1,-1)
    p.reach=windowed(v,4.23,4.85,5.14,5.58)
    if((i+n)%2)p.bend=windowed(v,9.42,9.97,10.43,11.07)*.88
    else p.drink=windowed(v,9.56,10.02,10.57,11.23)
    cases.push([home[0]-ground(...home).h*.38,home[1]-2,0,i])
   }
   players.push(p)
  }
  const story=!n&&count&&t>7.9&&t<14?{id:0,line:'찾았어요. 가방에 제 이름 대신 지난 시즌 등번호가 붙어 있더라고요.'}:null
  return {players,cases,story}
 }
 function maintenance(t,n){
  const a=[502,807],b=[1294,752],reverse=n%2
  const coach=path(t,reverse?b:a,[[.59,12.64,reverse?a:b,18,false]],reverse?-1:1)
  if(t>12.64)pivot(coach,t-13.36,reverse?-1:1,reverse?1:-1)
  coach.cart=true
  return {players:[],coach,sprinkler:true}
 }
 const periods={finish:11.95,wide:11.7,press:11.62,sprint:16.4,recovery:27.6,warmup:27.6,travel:18.2,rest:14.4}
 function create(options){
  const {count,seed=0,loose,keeper=false}=options
  const drill=fit(options.drill||'pass',count)
  if(drill==='pass'||drill==='corner')return motion.create({...options,corner:drill==='corner'})
  const sample=drill==='press'?pressing(count,seed):
   ({wide,finish:finishing,travel:travelDay,sprint:running,rest:maintenance,recovery,warmup:recovery})[drill]
  const period=periods[drill]
  const scene=time=>{
   const n=floor(time/period),t=time-n*period
   const frame=sample(t,n,seed,count,keeper)
   frame.players.forEach((p,i)=>{
    if(p.mode==='idle')p.phase=time*(.34+noise(seed,i)*.19)+i*.28
   })
   if(!frame.coach){
    const coach=frame.coach=ground(358,745,1,177)
    coach.phase=time*.43
    coach.reach=drill==='sprint'?windowed(t,.06,.36,1.65,2):windowed(t,.35,.83,1.19,1.53)*.81
   }
   return frame
  }
  return motion.withRecovery(scene,['finish','wide','press'].includes(drill)?loose:null)
 }
 return {names,capacity,minimum,schedule,lineup,fit,create,still,periods}
})(typeof WorldTraining==='undefined'?require('./world-training.js'):WorldTraining)
if(typeof module==='object'&&module.exports)module.exports=WorldDrills
