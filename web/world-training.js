'use strict'

// Pure choreography in stage pixels and seconds. All actions are sampled from
// the same clock so animation speed, pause and redraw never change the outcome.
const WorldTraining=(()=>{
 const {sin,cos,PI,hypot,round}=Math
 const lerp=(a,b,t)=>a+(b-a)*t
 const unit=t=>Math.max(0,Math.min(1,t))
 const ease=t=>t*t*(3-2*t)
 const ramp=(t,a,b)=>ease(unit((t-a)/(b-a)))
 const windowed=(t,a,b,c,d)=>ramp(t,a,b)*(1-ramp(t,c,d))
 const direction=(x,y)=>x<=y?1:-1
 const height=y=>47+y*.185
 const ground=(x,y,face=1,h=height(y))=>({x,y,h,face,mode:'idle',phase:0})
 const sole=p=>[p.x+p.face*20*p.h/60,p.y,0]
 const flight=(a,b,t,arc=0)=>{
  const u=unit(t),v=u+.16*u*(1-u)
  return [lerp(a[0],b[0],v),lerp(a[1],b[1],v),lerp(a[2],b[2],u)+4*arc*u*(1-u)]
 }
 function kick(p,t){
  if(t<-.46||t>.55)return
  p.mode='kick'
  // Negative is the backswing. The toe meets the ball exactly at t=0.
  p.swing=-.84*ramp(t,-.46,-.17)+1.44*ramp(t,-.17,0)+.4*ramp(t,0,.13)-ramp(t,.13,.55)
  p.weight=windowed(t,-.46,-.21,.04,.44)
 }
 function turn(p,t,from,to){
  p.face=t<0?from:to
  if(from===to)return
  p.glance=t>=-.21&&t<0
  p.front=Math.abs(t)<.12
  p.shift=windowed(t,-.27,-.06,.02,.23)
 }
 // Clamp each planted boot to a fixed ground point while the hips advance.
 // The opposite foot swings between the last and next contacts, then settles.
 function travel(a,b,u,run=false,bend=0){
  const dx=b[0]-a[0],dy=b[1]-a[1],dist=hypot(dx,dy)
  const face=direction(a[0],b[0])
  if(dist<1||u<=0||u>=1)return ground(...(u>=1?b:a),face)
  const point=f=>{
   const offset=bend*sin(PI*f)/dist
   return [a[0]+dx*f-dy*offset,a[1]+dy*f+dx*offset]
  }
  const progress=ease(u),[x,y]=point(progress)
  const p=ground(x,y,face),scale=p.h/60
  const steps=Math.max(2,round(hypot(dist,bend*2)/(height((a[1]+b[1])*.5)/60*(run?17:13)))+1)
  const at=progress*steps,beat=Math.min(steps-1,Math.floor(at)),f=at-beat
  const stride=sin(PI*f),planted=beat%2===0?-1:1
  p.mode=run?'run':'walk'
  p.stride=planted*cos(PI*f)*Math.min(1,at,steps-at)
  p.bob=-stride*(run?2.6:1.4)
  p.lean=(run?2.5:1.2)*sin(PI*u)
  const anchor=i=>unit(i/(steps-1))
  p.feet=[-1,1].map(side=>{
   const down=side===planted
   const [fx,fy]=point(down?anchor(beat):lerp(anchor(beat-1),anchor(beat+1),ease(f)))
   const lift=down?0:stride*(run?6.5:4)
   return {x:(fx-x)*face/scale,y:(fy-y)/scale-lift,lift,down}
  })
  return p
 }
 function moving(a,b,t,start,end,run=false){
  return travel(a,b,unit((t-start)/(end-start)),run)
 }
 function keeperAt(t,catchAt){
  const gather=windowed(t,catchAt-1.1,catchAt-.28,catchAt+.68,catchAt+1.67)
  const jump=windowed(t,catchAt-.35,catchAt,catchAt+.035,catchAt+.43)
  const hands=windowed(t,catchAt-.42,catchAt-.04,catchAt+.64,catchAt+1.01)
  const p=moving([1445,433],[1358,467],gather,0,1)
  if(p.face===1)reverseStep(p)
  p.h=141
  p.lift=jump*27
  if(hands>0){p.mode='catch';p.phase=hands}
  else if(p.mode==='idle')p.phase=t*.39
  return p
 }
 const gloves=p=>[p.x-29,p.y,98+(p.lift||0)]
 const bases=[[839,668],[575,671],[643,488],[1044,509],[1190,653],[1038,805],[630,849],[1390,735]]
 function passing(count,seed,rest){
  // Closed triangles joined at a common pivot, alternating left and right.
  const triangles=[[0,1,2],[0,3,4],[0,5,6],[0,4,7],[0,2,3],[0,6,1],[0,4,5]]
  const groups=triangles.filter(g=>g.every(i=>i<count))
  const noise=n=>{
   const x=sin(n*73.231+seed%65521)*43758.5453
   return x-Math.floor(x)
  }
  function owner(i){
   if(count<3)return count===2?Math.abs(i%2):0
   const round=Math.floor(i/3),slot=(i%3+3)%3
   const group=groups[(round+groups.length+seed%groups.length)%groups.length]
   return group[slot&&noise(round+105)>.5?3-slot:slot]
  }
  // Keep the outgoing player's feet planted past follow-through. A potential
  // receiver and two supporting runners rotate into space before the pass.
  function station(i,n){
   const [x,y]=bases[i]
   // If the station change coincides with a kick, defer it one touch.
   const phase=Math.floor((n+i%3-Number(owner(n-1)===i))/3)
   const k=i*300+phase*17
   return [x+(noise(k)*2-1)*55,y+(noise(k+1)*2-1)*26]
  }
  const beat=rest?4.2:2.35
  // Swap the off-ball pair on opposite arcs while the other wing combines.
  // Preserve each player's identity, bib, portrait and click target.
  function rotate(players,n,t){
   const ids=players.map((_,i)=>i)
   if(count<5||rest)return ids
   const round=Math.floor(n/3),slot=round+seed%groups.length
   const group=slot%groups.length
   const elapsed=(n%3)*beat+t
   for(const [index,l,r] of [[0,3,4],[1,1,2]]){
    const swaps=Math.floor(slot/groups.length)+Number(group>index)
    if(group===index&&elapsed<beat*2){
     const start=round*3,end=start+2
     const u=unit((elapsed-.44)/(beat*2-.81))
     players[l]=travel(station(l,start),station(r,end),u,true,74)
     players[r]=travel(station(r,start),station(l,end),u,true,74)
    }
    if((swaps+Number(group===index&&elapsed>=beat*2))%2){
     ids[l]=r;ids[r]=l
    }
   }
   return ids
  }
  function sample(time){
   const n=Math.floor(time/beat),t=time-n*beat
   const from=owner(n),to=owner(n+1),prev=owner(n-1)
   const old=i=>station(i,n),next=i=>station(i,n+1)
   const a=old(from),b=next(to)
   const facing=direction(a[0],b[0]),incoming=direction(a[0],station(prev,n-1)[0])
   const arrival=beat-.08
   const release=rest?2:arrival-Math.min(1.29,.49+hypot(a[0]-b[0],a[1]-b[1])/920)
   const players=[]
   for(let i=0;i<count;i++){
    const start=old(i),end=next(i)
    const delay=i===prev ? .16 : .05+noise(i+n)*.32
    const finish=i===to?arrival-.19:beat-.22
    const distance=hypot(end[0]-start[0],end[1]-start[1])
    const duration=Math.min(finish-delay,.38+distance/(rest?52:i===to?155:108))
    const begin=i===to?finish-duration:delay
    const p=moving(start,end,t,begin,begin+duration,i===to&&!rest&&distance>48)
    if(p.mode==='idle')p.phase=time*(.35+noise(i)*.19)+i*.47
    if(i===from&&count>1){
     turn(p,t-.46,incoming,facing)
     if(!rest)kick(p,t-release)
     if(t<.34)p.trap=sin(PI*t/.34)
    }else{
     const look=direction(start[0],a[0]),after=direction(end[0],b[0])
     if(i===to||count===1){
      const face=i===to&&count>1?-facing:1
      if(p.face!==face)reverseStep(p)
      p.glance=count>2&&t>.56&&t<1.01&&direction(end[0],station(owner(n+2),n+2)[0])!==face
     }else{
      const pivot=t-release-.32
      if(p.face!==(pivot<0?look:after))reverseStep(p)
      turn(p,pivot,look,after)
     }
    }
    players.push(p)
   }
   if(!count||rest)return {players}
   if(count===1){
    const p=players[0]
    return {players,ball:[p.x+42,p.y,Math.abs(sin(time*3))*7],owner:0}
   }
   const start=sole(ground(...a,facing)),end=sole(ground(...b,-facing))
   const incomingBall=sole(ground(...a,incoming))
   const ball=t<release?flight(incomingBall,start,ramp(t,.1,.77)):
    flight(start,end,(t-release)/(arrival-release),9)
   const ids=rotate(players,n,t)
   return {players:ids.map(i=>players[i]),ball,owner:t<release?ids[from]:t<arrival?null:ids[to],receiver:ids[to]}
  }
  return sample
 }
 function reverseStep(p){
  if(p.feet)for(const foot of p.feet)foot.x*=-1
  p.face*=-1
  p.lean=-(p.lean||0)
 }
 // The long second delivery knocks over a movable cone. The coach approaches
 // from below the crossing lane and must have cleared it before play resumes.
 const cone=[1045,686],coachHome=[842,831],resetSpot=[994,697]
 const kicker=[460,780],helper=[752,605]
 const cornerHomes=[kicker,helper,[926,472],[1183,522],[1296,658],[1060,541],[1431,755],[695,827]]
 const runs=[[0,0],[0,0],[80,4],[67,-57],[-140,-52],[-78,79],[-153,38],[-73,-16]]
 const hit=12.55,reset=18.05,clear=21.5
 function cornerFrame(time,count,hasKeeper){
  const regular=time>=clear
  const round=regular?Math.floor((time-clear)/10):0
  const t=regular?time-clear-round*10:time
  const short=regular&&round%3!==1
  const strike=regular?1.9:3
  const cross=short?strike+2:strike
  const catchAt=cross+1.62,back=catchAt+2.46
  const kg=keeperAt(t,catchAt)
  const service=sole(ground(...kicker)),support=sole(ground(...helper,-1))
  const runnerTime=regular?t:t<8?t:t-8
  const players=cornerHomes.slice(0,count).map((home,i)=>{
   const [dx,dy]=runs[i]
   const f=windowed(runnerTime,cross-1.48+i*.095,cross+.72+i*.13,cross+1.4+i*.11,cross+3.7+i*.09)
   const p=moving(home,[home[0]+dx,home[1]+dy],f,0,1,true)
   if(p.mode==='idle'){p.face=direction(home[0],kicker[0]);p.phase=time*.39+i*.47}
   if(i>1){
    const pivot=runnerTime<cross+2?runnerTime-cross-.52:cross+2.11-runnerTime
    if(p.face!==(pivot<0?-1:1))reverseStep(p)
    turn(p,pivot,-1,1)
    if(i===3||i===5)p.lift=sin(PI*unit((runnerTime-cross-1-.1*(i-3))/.52))*31
    if(!regular&&time>hit+.15+i*.085&&time<clear-.5){
     if(p.face!==direction(p.x,cone[0]))reverseStep(p)
     if(time>16+i*.32&&time<18+i*.32){p.mode='stretch';p.phase=(time-i*.32-16)*.5}
    }
   }
   return p
  })
  const second=!regular&&t>=back
  const when=second?11.1:strike
  const runup=windowed(t,when-1.03,when-.36,when+.56,when+1.62)
  const taker=moving([kicker[0]-66,kicker[1]+12],kicker,runup,0,1)
  if(taker.face<0)reverseStep(taker)
  if(!taker.feet)taker.phase=t*.44
  const signal=windowed(t,when-1.89,when-1.57,when-1.2,when-.94)
  if(signal>0){taker.mode='signal';taker.phase=signal}
  kick(taker,t-when)
  players[0]=taker
  const assist=players[1]
  assist.face=-1
  if(short){
   turn(assist,t-strike-1.28,-1,1)
   if(t>cross+.72)turn(assist,t-cross-1.2,1,-1)
   kick(assist,t-cross)
  }
  const coachProgress=windowed(time,14.26,17.24,18.83,clear)
  const coach=moving(coachHome,resetSpot,coachProgress,0,1)
  coach.h=178
  coach.bend=windowed(time,17.35,17.94,18.2,18.8)
  if(coach.mode==='idle'){coach.face=1;coach.phase=time*.36}
  let ball,owner=null
  const delivery=short?sole(ground(...helper)):service
  const target=hasKeeper?gloves(keeperAt(catchAt,catchAt)):[1406,453,12]
  if(second){
   const collect=[829,645]
   const at=windowed(t,12.68,13.98,15.67,17.3)
   const runner=moving(helper,collect,at,0,1)
   if(t<12.68||t>=17.3)runner.face=-1
   if(t>=13.98&&t<15.67)turn(runner,t-14.42,1,-1)
   kick(runner,t-15.08)
   players[1]=runner
   if(t<11.1){ball=service;owner=0}
   else if(t<hit){
    const u=(t-11.1)/(hit-11.1)
    ball=flight(service,[...cone,0],u)
    ball[2]=u<.77?sin(PI*u/.77)*99:sin(PI*(u-.77)/.23)*18
   }else if(t<14.03){
    const u=unit((t-hit)/1.48)
    ball=flight([...cone,0],sole(ground(...collect)),1-(1-u)**2)
    ball[2]=Math.abs(sin(PI*u*2))*35*(1-u)
   }else if(t<15.08){
    owner=1
    ball=flight(sole(ground(...collect)),sole(ground(...collect,-1)),ramp(t,14.05,14.79))
   }else if(t<16.34)ball=flight(sole(ground(...collect,-1)),service,(t-15.08)/1.26,8)
   else {owner=0;ball=service}
  }else if(t<strike){ball=service;owner=0}
  else if(short&&t<strike+.86)ball=flight(service,support,(t-strike)/.86,8)
  else if(t<cross){ball=flight(support,delivery,ramp(t,strike+1.05,strike+1.61));owner=1}
  else if(t<catchAt)ball=flight(delivery,target,(t-cross)/1.62,133)
  else if(hasKeeper&&t<catchAt+.58){ball=gloves(kg);owner='keeper'}
  else{
   const release=catchAt+(hasKeeper ? .58 : 0)
   const u=unit((t-release)/(back-release))
   const origin=hasKeeper?gloves(keeperAt(release,catchAt)):target
   ball=flight(origin,service,u,hasKeeper?58:23)
   if(u===1)owner=0
  }
  return {players,coach,keeper:hasKeeper?kg:null,ball,owner,
   prop:{cone,tilt:ramp(time,hit,hit+.3)*(1-ramp(time,reset-.22,reset+.19)),flag:[345,753],target:!hasKeeper},
   anecdote:time>=hit&&time<clear+4,receiver:short&&t<strike+.86?1:0}
 }
 // A roster can change while the ball is travelling. Let it run loose,
 // then send the nearest remaining player to collect it before restarting.
 function recover(frame,loose,t){
  const [x,y,z]=loose.ball,[dx,dy]=loose.velocity
  const stop=[Math.max(450,Math.min(1330,x+dx*.32)),Math.max(480,Math.min(800,y+dy*.32)),0]
  const u=unit(t/.72)
  const roll=flight([x,y,z],stop,1-(1-u)**2)
  roll[2]+=Math.abs(sin(PI*u*2))*16*(1-u)
  const distance=p=>hypot(p.x-stop[0],p.y-stop[1])
  const closest=frame.players.reduce((best,p)=>!best||distance(p)<distance(best)?p:best,null)
  if(!closest)return {...frame,owner:null,ball:roll}
  const i=frame.players.indexOf(closest),start=[closest.x,closest.y]
  const face=direction(closest.x,stop[0])
  const end=[stop[0]-face*20*height(stop[1])/60,stop[1]]
  const leg=.48+hypot(end[0]-start[0],end[1]-start[1])/145
  const arrive=.72+leg,returnAt=arrive+.32
  const p=moving(start,end,windowed(t,.72,arrive,returnAt,returnAt+leg),0,1,true)
  if(p.face!==face)reverseStep(p)
  frame.players[i]=p
  if(t<.72)return {...frame,owner:null,ball:roll}
  if(t<returnAt)return {...frame,owner:t>=arrive?i:null,ball:stop}
  const ready=sole(closest)
  if(t<returnAt+leg)return {...frame,owner:i,ball:sole(p)}
  const elapsed=t-returnAt-leg
  const goal=frame.ball
  if(elapsed<.65){
   turn(p,elapsed-.25,face,closest.face)
   return {...frame,owner:i,ball:flight(sole(ground(...start,face)),ready,ramp(elapsed,0,.56))}
  }
  if(elapsed<1.85){
   p.face=closest.face
   kick(p,elapsed-.78)
   return {...frame,owner:elapsed<.78?i:null,ball:flight(ready,goal,(elapsed-.78)/1.07,7)}
  }
  return {resume:elapsed-1.85}
 }
 function create({count,seed=0,keeper=false,corner=false,rest=false,loose}){
  const pass=passing(count,seed,rest)
  function sample(time){
   const scene=corner&&count>=2?cornerFrame(time,count,keeper):pass(time)
   if(!scene.coach)scene.coach={...ground(384,726,1,178),phase:time*.42}
   if(keeper&&!scene.keeper){
    const u=(time%12)/12
    const p=moving([1466,430],[1402,457],windowed(u,.1,.33,.63,.86),0,1)
    if(p.face>0)reverseStep(p)
    p.h=141
    p.phase=time*.42
    scene.keeper=p
   }
   return scene
  }
  return withRecovery(sample,rest?null:loose)
 }
 function withRecovery(sample,loose){
  if(!loose)return sample
  return time=>{
   const result=recover(sample(0),loose,time)
   return result.resume==null?result:sample(result.resume)
  }
 }
 return {create,travel,sole,withRecovery,ground,kick,reverseStep,turn,ramp,unit,windowed,flight}
})()
if(typeof module==='object'&&module.exports)module.exports=WorldTraining
