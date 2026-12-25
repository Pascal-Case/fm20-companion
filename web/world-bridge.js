'use strict'

// Paths use distance along the pavement, in 1600 × 900 stage pixels.
// Replaying a saved clock must also reproduce the queue, turns and shutter.
const WorldBridge=(()=>{
 const {sin,cos,PI,floor,min,max,abs}=Math
 const clamp=x=>max(0,min(1,x))
 const mix=(a,b,u)=>a+(b-a)*u
 const ease=u=>u*u*(3-2*u)
 const ramp=(t,a,b)=>ease(clamp((t-a)/(b-a)))
 const pulse=(t,a,b,c,d)=>ramp(t,a,b)*(1-ramp(t,c,d))
 const mod=(x,m)=>(x%m+m)%m
 const idle=(x,y,h,face,t)=>({x,y,h,face,mode:'idle',phase:t})
 const direction=(x,target)=>x<target?1:-1
 const rate=30, end=856, stop=273, startX=231, startY=268
 const route=[
  [0,587,553,121],[32,599,588,129],[72,622,638,141],[114,658,655,146],
  [210,755,663,149],[280,825,659,147],[362,903,641,143],[454,985,600,134],
  [620,1124,513,116],[742,1215,433,99],[797,1237,387,89],[end,1238,328,78]
 ]
 function point(d){
  let i=1
  while(i<route.length-1&&route[i][0]<d)i++
  const a=route[i-1],b=route[i],u=clamp((d-a[0])/(b[0]-a[0]))
  return [mix(a[1],b[1],u),mix(a[2],b[2],u),mix(a[3],b[3],u)]
 }
 // Use travelled distance, including on the steps. The supporting foot
 // stays on the same part of the path until the other foot takes over.
 function walk(path,d,speed,face,t,offset=0){
  const [x,y,h]=path(d)
  const p=idle(x,y,h,face,t*.43+offset)
  if(abs(speed)<.4)return p
  const scale=h/60,step=29,at=d/step+offset,b=floor(at),u=at-b
  const side=b%2===0?1:-1,lift=sin(PI*u),weight=clamp(abs(speed)/44)
  p.mode='walk'
  p.gait=Math.round(mod(at,2)*10)%20
  p.stride=cos(PI*u)*side*face*weight
  p.bob=-lift*1.55*weight
  p.lean=face*speed/105
  p.feet=[-1,1].map(s=>{
   const down=s===side
   const ground=(b+.5-offset+(down?0:ease(u)*2-1))*step
   const [fx,fy]=path(ground)
   const up=down?0:lift*4.6*weight
   return {x:(fx-x)*face/scale*weight,y:(fy-y)/scale*weight-up,lift:up,down}
  })
  return p
 }
 function turn(p,t,from,to){
  if(from===to)return
  p.face=t<0?from:to
  p.glance=t>-.32&&t<0
  p.front=abs(t)<.13
  p.shift=pulse(t,-.3,-.1,.08,.33)
 }
 // Build the line once, front to back. Each person brakes before their
 // reserved spot and waits for the next person to clear the narrow exit.
 function timetable(count,away,seed){
  const line=[]
  let photo=Infinity
  for(let i=0;i<count;i++){
   const prior=line[i-1]
   const first=away?1.05:4.95
   const jitter=((seed%71+i*37)%71)/71
   const start=prior?prior.start+floor(rate*(1.02+jitter*.52)):Math.round(first*rate)
   const samples=[]
   const top=101+jitter*14
   let v=0,q=0,wait=0,passed=false
   for(let tick=start;tick<start+rate*(30+count*5);tick++){
    const t=tick/rate
    let limit=end+60
    if(prior){
     const next=prior.samples[tick-prior.start]
     if(next!=null){
      const ahead=i===1&&!away&&t<photo+4.9?min(next,stop):next
      limit=max(0,ahead-(away?85+26*ramp(ahead,0,400):111-37*ramp(ahead,460,790)))
     }
    }
    if(!i&&!passed)limit=away?end-stop:352
    if(!i&&passed&&!away&&t<photo+4.95){
     q=mix(352,stop,ramp(t,photo-1.34,photo))
     v=0
    }else if(wait>0)wait--
    else{
     const target=min(top,Math.sqrt(max(0,2*135*(limit-q))))
     v+=max(-160/rate,min(120/rate,target-v))
     q=min(limit,q+v/rate)
     if(!i&&!passed&&q>=limit){
      passed=true
      photo=t+(away?0:1.76)
      if(away)wait=rate*1.4
      v=0
     }
    }
    samples.push(min(q,end))
    if(q>=end)break
   }
   line.push({start,samples:Float32Array.from(samples)})
  }
  return {line,photo,finish:line.length?(line.at(-1).start+line.at(-1).samples.length)/rate:0}
 }
 function create({count,away=false,seed=0,rain=false}){
  const {line,photo,finish}=timetable(count,away,seed)
  const close=away?finish+.65:(line.at(-1)?.start||0)/rate
  // The door stays open during a queue, even when the last player has
  // started waiting inside the bus well before the photo is over.
  const last=line.at(-1)
  const shut=away?close:last?close+last.samples.findIndex(d=>d>93)/rate+.5:0
  const leave=shut+1.52
  function vehicle(t){
   if(!count)return null
   const approach=away?0:(1-clamp(t/4.02))**1.75
   const exit=away?clamp((t-leave)/6.7)**1.6:0
   if(exit===1)return null
   const x=startX+1375*approach-996*exit
   const y=startY-150*approach+29*exit
   const door=ramp(t,away ? .12 : 4.15,away ? .91 : 4.87)*(1-ramp(t,shut,shut+.78))
   return {x,y,door,brake:!away&&t>2.35&&t<4.5||away&&t>shut&&t<leave,leaving:exit>0}
  }
  function passenger(i,t){
   const {start,samples}=line[i]
   const k=t*rate-start
   if(k<0||k>=samples.length)return null
   const j=floor(k),q=mix(samples[j],samples[j+1]??end,k-j)
   if(q<.1)return null
   const v=((samples[j+1]??end)-(samples[j-1]??0))*rate*.5
   const d=away?end-q:q,face=away?-1:1
   const p=walk(point,d,face*v,face,t*(.87+(i%5)*.08),i*.37)
   p.distance=d
   p.back=away?d<46:d>538
   p.opacity=ramp(d,0,29)*(1-ramp(d,795,end))
   p.step=d<94
   if(p.step){
    p.lift=abs(sin(PI*d/29))*5
    p.lean=away?1.6:-.8
   }
   const a=t-photo
   if(!i&&!away&&a>=-2.13&&a<5.33){
    // Two steps back to the small fan, then duck into the picture.
    turn(p,a<-.55?a+1.49:a+.15,a<-.55?1:-1,a<-.55?-1:1)
    if(p.face<0&&p.feet)for(const f of p.feet)f.x*=-1
    p.bend=pulse(a,.08,.78,4.38,4.97)*1.08
    p.front=a>.05&&a<4.59
    p.wave=pulse(a,.43,.92,1.71,2.2)+pulse(a,3.12,3.53,4.3,4.68)
    p.wink=a>3.98&&a<4.31
    p.smile=true
   }else{
    const greet=!i&&away?pulse(a,-.52,-.05,1.08,1.56):
     (i+seed)%3!==1?pulse(d,166,211,279,323):0
    if(greet){
     p.wave=greet;p.front=greet>.64;p.smile=true
    }else if(d>118&&d<261&&i%2)p.glance=d>176&&d<218
    if(d>370&&d<468&&i%3===1)p.nod=sin((d-370)*PI/98)
   }
   return p
  }
  function sample(t){
   const bus=vehicle(t),players=line.map((_,i)=>passenger(i,t))
   const beat=t-photo
   const photoDay=!away&&count>0
   const frame={players,bus,photo:beat,finished:t>(away?leave+6.7:finish),extras:[]}
   const visible=players.filter(p=>p&&p.distance>74&&p.distance<560)
   const first=visible[0]
   const recognized=away?1.26:2.5
   const active=count>0&&t<finish
   // Two friends outside the pub. One taps the other, who finishes
   // their sentence before turning to see what is going on.
   const chatting=mod(t+seed%9,11.7)
   const pub=frame.pub=idle(222,685,150,-1,t*.39)
   const friend=idle(147,699,146,1,t*.45+.3)
   if(active&&t>=recognized-.6&&t<recognized+5.6){
    const u=t-recognized
    pub.reach=pulse(u,-.08,.23,.41,.77)
    pub.glance=u>-.5&&u<.87
    turn(pub,u-.88,-1,1)
    if(u<.59)pub.glance=true
    friend.front=u>.77&&u<1.18
    friend.wave=pulse(u,1.36,1.81,3.12,3.7)
    pub.wave=pulse(u,2,2.39,3.93,4.42)
   }else{
    pub.reach=pulse(chatting,.65,1,1.34,1.8)*.56
    friend.nod=pulse(chatting,1.18,1.38,1.46,1.74)
    pub.nod=pulse(chatting,4.53,4.78,4.94,5.2)
    friend.reach=pulse(chatting,3.3,3.68,4.41,4.95)*.56
    if(active&&t>=recognized+5.6)turn(pub,t-recognized-6.02,1,-1)
   }
   frame.extras.push(friend)
   // Front rail. The signal travels down the rail, not around the crowd
   // on a shared loop. Only fans near a passing player reply.
   for(let i=0;i<4;i++){
    const x=[312,400,493,576][i]
    const fan=idle(x,[780,748,769,738][i],[150,127,145,139][i],1,t*(.35+i*.027)+i*.26)
    fan.back=i!==1
    const u=t-recognized-i*.31
    const nearest=visible.find(p=>abs(p.x-x-195)<82&&p.wave>.15)
    const cheer=count?pulse(u,.53,.94,2.17+i*.13,2.73+i*.13):0
    const bye=away&&bus?pulse(t-leave,i*.21-.3,i*.21+.28,3.4+i*.17,4.2+i*.17):0
    fan.wave=max(cheer,bye,nearest&&i>1?pulse(nearest.x-x,113,148,221,276):0)
    const backToFriends=(away?leave+5.2:finish)+i*.47
    if(!count||t>backToFriends){
     const v=mod(t+i*.8,14.8)
     fan.back=false
     turn(fan,count?t-backToFriends-.21:1,1,i%2?-1:1)
     fan.nod=pulse(v,2,2.22,2.4,2.72)
     fan.reach=pulse(v,4,4.57,4.98,5.48)*.5
    }else if(active&&i===1)fan.face=t<recognized+1.07?-1:1
    if(i===0)frame.stand=fan
    else frame.extras.push(fan)
   }
   const show=photoDay?ramp(beat,5.72,7.28):0
   const kid=frame.child=idle(784-27*show,747+36*show,105,show>.48?-1:1,t*.53)
   const parent=frame.parent=idle(687,784,150,1,t*.38)
   parent.back=show<.44&&active
   const lift=photoDay?pulse(beat,-2.63,-2.13,1.66,2.33)+pulse(beat,3.02,3.52,4.38,4.97):
    away&&count?pulse(beat,-1.89,-1.37,.91,1.53):0
   kid.scarf=lift
   kid.lift=lift*abs(sin(t*5.3))*7
   kid.smile=lift>.2
   kid.front=lift>.5
   kid.blink=photoDay&&beat>1.46&&beat<1.7
   if(show>0&&show<1){
    const walkBack=walk(d=>[784-d*.6,747+d*.8,105],show*45,43*sin((beat-5.72)*PI/1.56),-1,t)
    Object.assign(kid,walkBack)
   }
   const review=photoDay&&beat>=7?pulse(mod(beat-7,18.1),0,.5,4.64,5.32):0
   kid.phone=review
   parent.bend=review*.57
   if(rain)parent.umbrella=photoDay?
    .26+.74*pulse(beat,-1.93,-1.25,4.51,5.1)-.26*pulse(beat,-3.3,-2.71,-1.95,-1.25):.52
   // A gust after the bus rush. The child holds on to one end, the
   // adult catches the other, then both check the scarf together.
   const gust=t-(count?(away?leave+10:Math.max(finish+4,photo+14)):6)
   if(gust>0&&gust<6){
    kid.phone=0
    kid.face=-1
    kid.loose=pulse(gust,0,.68,2.32,3.12)
    kid.front=gust>3.2&&gust<4.23
    parent.bend=pulse(gust,.46,1.27,2.9,3.59)*.65
    parent.reach=pulse(gust,.63,1.32,2.46,3.26)
    if(rain)parent.umbrella+=.3*kid.loose
    frame.scarf=gust>1.41
   }
   const press=frame.press=idle(1039,718,149,-1,t*.47)
   if(photoDay){
    press.camera=pulse(beat,-.83,-.24,1.72,2.29)+pulse(beat,3.08,3.55,4.44,4.97)
    press.signal=pulse(beat,2.32,2.61,2.99,3.25)
    press.flash=max(0,1-abs(beat-1.55)/.09,1-abs(beat-4.11)/.09)
    frame.story=beat>=1.65&&beat<13.5
   }
   if(!press.camera&&!press.signal&&first&&(!photoDay||beat>5.24)){
    press.camera=pulse(first.x,772,830,910,976)
   }
   if(!active)press.nod=pulse(mod(t,7.6),.5,1.06,2.62,3.03)
   frame.stall=idle(1502,879,154,-1,t*.44)
   frame.stall.reach=.72*pulse(mod(t,10.6),1.2,1.65,2.87,3.6)
   crowd(frame,t)
   return frame
  }
  // The right turnstile belongs to supporters. Stagger the ticket checks
  // and keep walking groups on the near pavement, clear of the bus lane.
  function crowd(frame,t){
   const extras=frame.extras
   extras.push(idle(1096,438,110,-1,t*.41),idle(1491,452,110,-1,t*.53))
   const gate=d=>[1720-d*.94+max(0,d-429)*.81,598-d*.36-max(0,d-399)*.62,114-d*.066]
   for(let i=0;i<6;i++){
    const cycle=mod(t+i*2.64,15.84)
    const d=cycle<10?cycle*39:cycle<11?409.5-19.5*(11-cycle)**2:
     cycle<11.46?409.5:409.5+127*((cycle-11.46)/4.38)**1.32
    const speed=cycle<10?39:cycle<11?39*(11-cycle):
     cycle<11.46?0:38*((cycle-11.46)/4.38)**.32
    const p=walk(gate,d,speed,-1,t,i*.16)
    if(d<383)p.tile='ticket'+p.gait
    p.back=true
    p.opacity=1-ramp(d,468,516)
    p.gate=true
    if(rain&&i%3===0){
     p.umbrella=.36
     p.fold=ramp(cycle,9.02,10.57)
     if(p.fold>0)p.tile=null
    }
    extras.push(p)
   }
   const near=d=>[d-170,891+7*sin(d/110)-91*ramp(d,1120,1360),148-13*ramp(d,1120,1360)]
   for(let i=0;i<4;i++){
    const u=mod(t+i*8.23+2.4,32.92)
    const pair=i===0||i===2
    const pause=pair?pulse(u,5.9,7,8.19,9.1):0
    const progress=s=>s*49-(pair?103*ramp(s,5.25,8.49):0)
    const dist=progress(u)
    const leader=walk(near,dist,(progress(u+.01)-progress(u-.01))*50,1,t,i*.37)
    if(!pause&&dist<1100)leader.tile='walk'+leader.gait
    leader.glance=pause>.4
    leader.stall=dist>1150
    leader.opacity=dist>1392?0:1
    if(i===1&&rain)leader.umbrella=.55
    extras.push(leader)
    if(pair){
     const trailing=s=>s*49-111-72*ramp(s,3,5.9)-31*ramp(s,8.1,9.9)
     const partner=walk(near,trailing(u),(trailing(u+.01)-trailing(u-.01))*50,1,t,i*.41)
     if((u<3||u>10)&&trailing(u)<1100)partner.tile='walk'+partner.gait
     partner.h=i===2?101:143
     partner.y-=5
     partner.stall=trailing(u)>1150
     partner.opacity=trailing(u)>1392?0:1
     extras.push(partner)
    }
   }
   // Off to the side people browse a scarf and talk between arrivals.
   const browse=mod(t+1.8,13.6)
   const shopper=idle(1248,883,149,1,t*.4)
   shopper.back=browse<6.65
   shopper.reach=pulse(browse,2.12,2.68,3.56,4.12)
   extras.push(shopper)
   const mate=idle(1341,878,142,-1,t*.48)
   mate.nod=pulse(browse,7.37,7.67,7.82,8.19)
   mate.wave=pulse(browse,8.22,8.73,9.04,9.64)*.63
   extras.push(mate)
  }
  return {sample,finish,photo,leave}
 }
 return {create}
})()
if(typeof module==='object'&&module.exports)module.exports=WorldBridge
