'use strict'

// Run separately from the dependency-free analysis tests. No game files needed.
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {readFileSync}=require('node:fs')
const {join}=require('node:path')
const {chromium}=require('playwright')
const read=name=>readFileSync(join(__dirname,'..','web',name),'utf8')
const page=read('index.html').replace('/*STYLE*/',read('style.css'))
  .replace('/*ANALYSIS*/',read('analysis.js')).replace('/*FONTS*/',read('fonts.js')).replace('/*REPLAY*/',read('replay.js'))
  .replace('/*MATCHDAY_STYLE*/',read('matchday.css')).replace('/*MATCHDAY*/',read('matchday.js'))
  .replace('/*APP*/',read('app.js'))

function snapshot(n){
  const players=['가나다','Player B','Player C'].map((name,i)=>({name,uid:i+1,ca:100+i,pa:125,team_id:1}))
  const lineup=[...players,{uid:4,name:'Former player'}].map(({uid,name},i)=>({
    uid,name,played:i!==1,started:i===0,goals:0,assists:0,shots:2,on_target:1,passes:7,completed:6,condition:90
  }))
  const matches=Array.from({length:n},(_,i)=>{
    const us=i%2
    const date=new Date(Date.UTC(2024,10,1-i)).toISOString().slice(0,10)
    const sides=[0,1].map(j=>({name:us===j?'Local':'Visitors',id:us===j?1:2,
      score:j?1:i%3,shots:10,on_target:3,passes:20,completed:18}))
    return {date,us,id:i,competition:'League',goals:[{side:1,scorer:'Player B',minute:12}],tactics:[],lineup,sides}
  })
  return {squad:{players:players.map(p=>({'이름':p.name,'나이':'19'}))},
    save:{players,history:{matches,team_id:1}}}
}

test('Dashboard keyboard, snapshot and layout regressions',async t=>{
  const browser=await chromium.launch({executablePath:process.env.QA_BROWSER||undefined})
  t.after(()=>browser.close())
  const p=await browser.newPage({viewport:{width:760,height:540},offline:true,reducedMotion:'reduce'})
  const issues=[]
  p.on('pageerror',e=>issues.push(e.message))
  p.on('request',r=>issues.push(r.url()))
  p.setDefaultTimeout(4000)
  await p.setContent(page)
  const load=data=>p.evaluate(v=>receive(v),data)
  const el=s=>p.locator(s)
  const click=s=>el(s).first().click()
  const press=k=>p.keyboard.press(k)
  const active=s=>p.evaluate(sel=>document.activeElement.matches(sel),s)
  const key=()=>el('.game[aria-pressed=true]').getAttribute('data-match')

  await t.test('Tab skips the full list and every score is home first',async()=>{
    for(const n of [67,200]){
      await load(snapshot(n))
      await el('#limit').focus()
      await press('Tab')
      assert.ok(await active('.game'))
      await press('Tab')
      assert.ok(await active('#openMatchday'))
      await press('Tab')
      assert.ok(await active('#playGoals'))
      await press('Tab')
      assert.ok(await active('[data-detail=numbers]'))
    }
    const above=await el('.metric summary').evaluateAll(rows=>rows.filter(row=>
      row.getBoundingClientRect().bottom<=document.getElementById('detail').getBoundingClientRect().bottom).length)
    assert.ok(above>=4)
    assert.equal(await el('#compact').getAttribute('aria-pressed'),'true')
    assert.ok(await el('#scorers').isHidden())
    await click('#toggleGoals')
    assert.ok(await el('#scorers').isVisible())
    await click('#toggleGoals')
    await click('#compact')
    assert.ok(await el('#scorers').isVisible())
    await click('#compact')
    assert.match(await el('.metric summary').first().getAttribute('aria-label'),/이번 .*직전 평균 .*차이 .*유효 .*전체/)
    await click('[data-detail=form]')
    for(let i=0;i<6;i++){
      await el('.game').nth(i).click()
      for(const selector of ['.game[aria-pressed=true]','.final','.recent:first-of-type']){
        const score=el(selector+' .result').first()
        assert.equal(await score.innerText(),`${i%3} – 1`)
        assert.equal(await score.locator('b').innerText(),String(i%2?1:i%3))
      }
    }
  })

  await t.test('Nested sample visits restore the original control and handle missing games',async()=>{
    await click('[data-detail=numbers]')
    await el('#league').selectOption('League')
    await el('#venue').selectOption('1')
    await el('#limit').selectOption('5')
    const positions=[]
    for(const id of ['shots','against']){
      const sel=`[data-metric="${id}"]`
      await click(sel+' summary')
      const link=el(sel+' .sample button').last()
      await link.focus()
      positions.push([await key(),await link.getAttribute('data-match'),await el('#detail').evaluate(e=>e.scrollTop)])
      await press('Enter')
    }
    for(const [game,target,top] of positions.reverse()){
      await click('#backCompare')
      assert.equal(await key(),game)
      assert.ok(await active(`details[open] .sample button[data-match="${target}"]`))
      assert.equal(await el('#detail').evaluate(e=>e.scrollTop),top)
      assert.deepEqual(await el('.tools select').evaluateAll(xs=>xs.map(e=>e.value)),['League','1','5'])
    }
    await press('Enter')
    const data=snapshot(200)
    data.save.history.matches.splice(5,1)
    await load(data)
    await click('#backCompare')
    assert.match(await el('#warning').innerText(),/비교하던 경기/)
  })

  await t.test('Korean text, caret and selection survive new data and IME composition',async()=>{
    await click('[data-page=players]')
    await el('#group').selectOption('prospect')
    await click('[data-sort=name]')
    await el('#query').fill('가나')
    assert.ok(await p.evaluate(()=>{
      const q=document.getElementById('query')
      q.setSelectionRange(0,1,'backward')
      for(let i=1;i<=10;i++){
        receive({squad,save:{...save,imported_unix_ms:i}})
        if(document.activeElement!==q||q.selectionStart!==0||q.selectionEnd!==1||q.selectionDirection!=='backward')return false
      }
      q.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}))
      receive({squad,save:{...save,imported_unix_ms:11}})
      if(save.imported_unix_ms!==10)return false
      q.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}))
      return save.imported_unix_ms===11 && q.value==='가나' && document.activeElement===q
    }))
  })

  await t.test('Match profiles and return do not replace the roster search or sort',async()=>{
    await click('[data-page=match]')
    await click('[data-detail=lineup]')
    for(let i=0;i<10;i++){
      const uid=i%4+1, button=`[data-player="uid-${uid}"]`
      await el(button).focus()
      await press('Enter')
      assert.ok(await active('#profileName'))
      assert.equal(await el('.appearance .line b').first().innerText(),uid===1?'선발':uid===2?'미출전':'교체')
      assert.ok(await el('.appearance .line').first().evaluate(e=>e.getBoundingClientRect().bottom<=innerHeight))
      assert.equal(await el('.ability').count(),uid===4?0:1)
      await press('Tab')
      assert.ok(await active('#backMatch'))
      await press('Enter')
      assert.ok(await active(button))
    }
    await click('[data-page=players]')
    assert.equal(await el('#query').inputValue(),'가나')
    assert.equal(await el('#group').inputValue(),'prospect')
    assert.equal(await el('[aria-sort=ascending] button').getAttribute('data-sort'),'name')
    await el('#query').fill('')
  })

  await t.test('All ten sort controls remain exposed in both tab directions',async()=>{
    for(const width of [320,390,760]){
      await p.setViewportSize({width,height:844})
      await el('#table').evaluate(e=>e.scrollLeft=0)
      await el('[data-sort=name]').focus()
      for(let i=0;i<10;i++){
        const visible=await el('[data-sort]').nth(i).evaluate(e=>{
          const r=e.getBoundingClientRect()
          return e===document.activeElement && [r.left+1,r.right-1].every(x=>
            e.contains(document.elementFromPoint(x,r.top+r.height/2)))
        })
        assert.ok(visible,`sort ${i} obscured at ${width}`)
        if(i===9)break
        await press('Tab')
      }
      for(let i=8;i>=0;i--){
        await press('Shift+Tab')
        assert.ok(await el('[data-sort]').nth(i).evaluate(e=>{
          const r=e.getBoundingClientRect()
          return e===document.activeElement && e.contains(document.elementFromPoint(r.left+1,r.top+8))
        }),`reverse sort ${i} obscured at ${width}`)
      }
    }
  })

  await t.test('10 source updates preserve heading and scroll, old boards stay labelled',async()=>{
    await p.setViewportSize({width:760,height:540})
    await click('#connection')
    const heading=await el('.source h1').elementHandle()
    const pos=await el('.source').evaluate(e=>{e.scrollTop=120;return e.scrollTop})
    const state={state:'collecting',expires_unix_ms:Date.now()+60000,screen:{},
      observed:{score:[2,0],home:'Local',away:'Visitors',last_seen_unix_ms:1}}
    for(let i=1;i<=10;i++)await load({...state,last_success_unix_ms:i*1000})
    assert.ok(await heading.evaluate(h=>h.isConnected))
    assert.equal(await el('.source').evaluate(e=>e.scrollTop),pos)
    await click('[data-page=live]')
    assert.match(await el('#connectionLabel').innerText(),/전광판 대기/)
    assert.equal(await el('#liveScore').innerText(),'2 – 0')
    const board=await el('.board').elementHandle()
    await load({...state,screen:{board:{}},observed:{...state.observed,
      shots:{values:[5,0],observed_unix_ms:10},score:[3,0],score_changes:[{clock:'30',score:[3,0]}]}})
    assert.ok(await board.evaluate(e=>e.isConnected))
    assert.equal(await el('#liveScore').innerText(),'3 – 0')
    assert.equal(await el('#changes .line b').innerText(),'3 – 0')
    assert.deepEqual(await el('#shots strong').allInnerTexts(),['5','0'])
    assert.deepEqual(await el('#possession strong').allInnerTexts(),['—','—'])
    assert.match(await el('#connectionLabel').innerText(),/전광판 감지/)
    await load({...state,expires_unix_ms:1})
    assert.match(await el('#connectionLabel').innerText(),/갱신 지연/)
  })

  await t.test('Live formation archives stay selected through scoreboard updates',async()=>{
    const point={name:'4-4-2',clock:'12:00',score:[1,0],observed_unix_ms:1000,metrics:{shots:[3,2]}}
    const prior={home:'Local',away:'Guests',first_seen_unix_ms:900,last_seen_unix_ms:2000,
      score:[1,1],shots:{values:[5,6],observed_unix_ms:2000},formations:[[point],[]]}
    await load({observed_history:[prior]})
    await el('#observation').selectOption('900')
    assert.match(await el('#homeShape').innerText(),/4-4-2 · 12:00/)
    await load({state:'collecting',observed:{home:'Blue',away:'Red',score:[0,0],last_seen_unix_ms:3000}})
    assert.equal(await el('#boardHeading').innerText(),'보관한 전광판')
    assert.deepEqual((await el('#shapeObservations tbody td').allInnerTexts()).slice(1),['4-4-2','0 – 1','2 – 4','—','—'])
    await el('#observation').selectOption('')
    assert.equal(await el('#home').innerText(),'Blue')
    assert.equal(await el('#shapeObservations tbody').count(),0)
  })

  await t.test('Formation changes, team switch, profile return and unavailable records',async()=>{
    const data=snapshot(5)
    const a={name:'4-4-2',roles:'DL DC DC DR ML MC MC MR ST ST'.split(' ')}
    const b={name:'4-1-4-1',roles:'DL DC DC DR DM ML MC MC MR ST'.split(' ')}
    for(const f of data.save.history.matches){
      f.formations=[{opening:b,closing:a,changes:[]},{opening:a,closing:a,reconciled:true,
        changes:[{minute:49,shape:b,tactic:'<wide>'},{minute:75,shape:a}]}]
      f.lineup[0].starting_role='DC'
      f.lineup[0].off_minute=49
    }
    await load(data)
    await click('[data-page=match]')
    await el('#venue').selectOption('1')
    await el('.game').last().click()
    await click('[data-detail=tactics]')
    assert.equal(await el('#shapeSide1').getAttribute('aria-pressed'),'true')
    assert.equal(await el('.shape-field text').count(),22)
    assert.equal(await el('#phase1 .preset').textContent(),'<wide>')
    await el('#phase1').focus()
    await press('Enter')
    assert.deepEqual(await el('.shape-field figcaption b').allInnerTexts(),['4-4-2','4-1-4-1'])
    await click('.position-log summary')
    await click('.position-log button')
    await click('#backMatch')
    assert.ok(await active('.position-log button'))
    assert.equal(await el('#phase1').getAttribute('aria-pressed'),'true')
    await click('#showClosing')
    assert.equal(await el('.shape-field figcaption b').last().innerText(),'4-4-2')
    await click('#shapeSide0')
    assert.equal(await el('.phase strong').count(),0)
    assert.match(await el('.phase-list').innerText(),/변경 시점/)
    await load(snapshot(5))
    assert.match(await el('#sheet').innerText(),/선발 배치를 확인하지 못했습니다/)
  })

  await t.test('All competitions show names, ground, accessible scores and local UID logos',async()=>{
    const data=snapshot(4)
    const pixel='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
    data.logos={clubs:{71:pixel,72:pixel,73:pixel},competitions:{71:pixel}}
    const comps=['English Premier League','UEFA Champions League','Test <Cup>','Friendly']
    for(const [i,g] of data.save.history.matches.entries()){
      g.competition=comps[i]
      g.competition_uid=71+i
      g.sides[g.us].club_uid=71
      if(i<2)g.sides[1-g.us].club_uid=72+i
    }
    await load(data)
    await el('#league').selectOption('')
    await el('#venue').selectOption('')
    await click('.game')
    assert.deepEqual(await el('.competition').allInnerTexts(),['EPL','UCL','Test <Cup>','친선'])
    assert.match(await el('.game').first().getAttribute('aria-label'),/English Premier League.*홈 0 대 원정 1/)
    assert.deepEqual(await el('.game .ground').allInnerTexts(),['홈','원정','홈','원정'])
    const ids=selector=>el(selector).evaluateAll(xs=>xs.map(x=>Number(x.dataset.uid)))
    assert.deepEqual(await ids('.rival img'),[72,73])
    assert.equal(await el('.rival svg').count(),2)
    assert.deepEqual(await ids('.club img'),[71,72])
    assert.deepEqual(await ids('.competition-mark'),[71])
    await p.evaluate(()=>Promise.all(Array.from(document.images,img=>img.decode())))
    await press('ArrowDown')
    assert.deepEqual(await ids('.club img'),[73,71])
    assert.equal(await el('.competition-mark').count(),0)
    await p.setViewportSize({width:1400,height:880})
    assert.deepEqual(await el('.competition').allInnerTexts(),['프리미어 리그','챔피언스 리그','Test <Cup>','친선 경기'])
    await el('#league').selectOption('Test <Cup>')
    assert.equal(await el('.game').count(),1)
    assert.equal(await el('.competition').innerText(),'Test <Cup>')
    assert.equal(await el('.club svg').count(),1)
    await load(snapshot(3))
    assert.equal(await el('.game img,.board img').count(),0)
    assert.equal(await el('.game .competition').count(),3)
  })
  assert.deepEqual(issues,[])
})

test('Desktop font preview, cancellation, acknowledgement and reset',async t=>{
  const browser=await chromium.launch({executablePath:process.env.QA_BROWSER||undefined})
  t.after(()=>browser.close())
  const p=await browser.newPage({viewport:{width:760,height:540},offline:true})
  const errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  p.on('request',r=>errors.push(r.url()))
  p.setDefaultTimeout(8000)
  await p.evaluate(()=>{
    window.chrome??={}
    window.fontRequests=[]
    window.chrome.webview={addEventListener(){},postMessage(value){window.fontRequests.push(value)}}
  })
  await p.setContent(page)
  const el=s=>p.locator(s)
  const click=s=>el(s).first().click()
  const load=v=>p.evaluate(x=>receive(x),v)
  const chosen=()=>p.evaluate(()=>document.documentElement.style.getPropertyValue('--chosen-font'))
  const requests=()=>p.evaluate(()=>window.fontRequests)
  const search=n=>el('#fontSearch').fill(n)
  const options=['Example','Noto Serif KR','맑은 고딕','Noto Sans KR','KoPub돋움체 Medium','<Fake&Name>']
  await load({font_options:options,font_family:'Removed'})
  await load(snapshot(20))
  assert.equal(await chosen(),'')
  await click('.game')
  await click('[data-detail=duel]')
  await click('#fontButton')
  assert.deepEqual((await el('#fontList span').allTextContents()).slice(0,5),['기본 글꼴',options[3],options[2],options[4],options[1]])
  assert.ok((await el('#fontList span').allTextContents()).includes(options[5]))
  await search('no such font')
  assert.equal(await el('#fontApply').isDisabled(),true)
  await search('맑은고딕')
  await load(snapshot(20))
  assert.equal(await el('#fontSearch').inputValue(),'맑은고딕')
  assert.equal(await el('#fontName').textContent(),'맑은 고딕')
  await p.keyboard.press('Escape')
  await el('#fontDialog').waitFor({state:'hidden'})
  assert.equal(await chosen(),'')
  assert.deepEqual(await requests(),[])
  assert.equal(await el('[data-detail=duel]').getAttribute('aria-pressed'),'true')
  await click('#fontButton')
  await search('noto sans')
  await p.keyboard.press('ArrowDown')
  await p.keyboard.press('Enter')
  assert.deepEqual(await requests(),[{font_family:'Noto Sans KR'}])
  assert.equal(await chosen(),'')
  await load({font_saved:false,font_family:'Noto Sans KR'})
  assert.ok(await el('#fontNotice').isVisible())
  assert.equal(await chosen(),'')
  await click('#fontApply')
  await load({font_saved:true,font_family:'Noto Sans KR'})
  assert.match(await chosen(),/^"Noto Sans KR", "FM20 Local /)
  for(const s of ['body','.opp b','.final .result','#league']){
    assert.match(await el(s).first().evaluate(x=>getComputedStyle(x).fontFamily),/^"Noto Sans KR"/)
  }
  await click('#fontButton')
  await click('#fontReset')
  await click('#fontCancel')
  assert.match(await chosen(),/^"Noto Sans KR", "FM20 Local /)
  await click('#fontButton')
  await click('#fontReset')
  await click('#fontApply')
  await load({font_saved:true,font_family:''})
  assert.equal(await chosen(),'')
  assert.deepEqual((await requests()).at(-1),{font_family:''})
  assert.deepEqual(errors,[])
})

test('Saved goal replay stays inside the selected scoreboard',async t=>{
  const browser=await chromium.launch({executablePath:process.env.QA_BROWSER||undefined})
  t.after(()=>browser.close())
  const p=await browser.newPage({viewport:{width:1400,height:900},offline:true,reducedMotion:'no-preference'})
  const issues=[]
  p.on('pageerror',e=>issues.push(e.message))
  p.on('request',r=>issues.push(r.url()))
  p.setDefaultTimeout(8000)
  await p.clock.install()
  await p.setContent(page)
  await p.clock.pauseAt(new Date(await p.evaluate(()=>Date.now()+2000)))
  const el=s=>p.locator(s).first()
  const click=s=>el(s).evaluate(b=>b.click())
  const press=k=>p.keyboard.press(k)
  const score=()=>el('.final .result').innerText()
  const seek=()=>el('#goalSeek').inputValue()
  const run=ms=>p.clock.runFor(ms)
  const load=data=>p.evaluate(v=>receive(v),data)
  const make=()=>{
    const data=snapshot(20)
    const f=data.save.history.matches[0]
    f.us=1
    f.sides[0].score=1
    f.sides[1].score=2
    f.goals=[{minute:14,side:0,scorer:'<Player A>'},{minute:74,side:1},{minute:90,added:3,side:1,scorer:'Player C'}]
    return data
  }
  const noMotion=async()=>assert.equal(await p.locator('.goal-net,[style*="translateX"]').count(),0)

  await t.test('Play, pause, equalize and turn the game around, leaving final stats intact',async()=>{
    await load(make())
    await click('[data-metric="shots"] summary')
    await el('#gameList').evaluate(e=>{e.scrollTop=80})
    const scroll=await el('#gameList').evaluate(e=>e.scrollTop)
    const sheet=await el('#sheet').innerText()
    await el('#playGoals').focus()
    await press('Enter')
    assert.equal(await score(),'0 – 0')
    assert.equal(await el('.replay-final').innerText(),'최종 1 – 2')
    assert.equal(await p.evaluate(()=>document.activeElement.id),'goalSeek')
    assert.ok(await el('#scorers').isHidden())
    await run(550)
    assert.equal(await score(),'1 – 0')
    assert.equal(await el('.replay-who strong').innerText(),'<Player A>')
    const startPath=await el('.goal-net.c0 path').getAttribute('d')
    await click('#goalPlay')
    await run(170)
    assert.notEqual(await el('.goal-net path').getAttribute('d'),startPath)
    await run(1600)
    assert.equal(await seek(),'1')
    await noMotion()
    await click('#goalPlay')
    await run(1350)
    assert.equal(await score(),'1 – 1')
    assert.match(await el('.final small').innerText(),/74′ · 동점골/)
    assert.equal(await el('.replay-who strong').innerText(),'선수 미확인')
    await run(1300)
    assert.equal(await score(),'1 – 2')
    assert.ok(await el('.goal-net.c1').isVisible())
    assert.match(await el('#goalSeek').getAttribute('aria-valuetext'),/90\+3′ · 역전골.*Player C/)
    assert.equal(await el('#goalPlay').getAttribute('aria-label'),'처음부터 재생')
    await run(2500)
    await noMotion()
    assert.equal(await seek(),'3')
    await click('#goalPlay')
    assert.equal(await score(),'0 – 0')
    assert.equal(await el('.game .result').innerText(),'1 – 2')
    assert.equal(await el('#sheet').innerText(),sheet)
    await press('Escape')
    assert.equal(await score(),'1 – 2')
    assert.ok(await el('#scorers').isVisible())
    assert.equal(await p.evaluate(()=>document.activeElement.id),'playGoals')
    assert.equal(await el('#gameList').evaluate(e=>e.scrollTop),scroll)
    assert.ok(await el('[data-metric="shots"]').evaluate(e=>e.open))
  })

  await t.test('Continuous scrubbing, reversed goals, fast input and motion preference changes',async()=>{
    await click('#playGoals')
    const box=await el('#goalSeek').boundingBox()
    await p.mouse.move(box.x+8,box.y+box.height/2)
    await p.mouse.down()
    await p.mouse.move(box.x+box.width-8,box.y+box.height/2,{steps:6})
    await p.mouse.up()
    assert.equal(await seek(),'3')
    await press('ArrowLeft')
    assert.equal(await score(),'1 – 1')
    assert.ok(await el('.goal-net.c1').isVisible())
    await press('Home')
    await press('ArrowRight')
    assert.equal(await p.locator('.goal-net').count(),1)
    assert.ok(await el('.goal-net.c0').isVisible())
    await run(2000)
    assert.equal(await seek(),'1')
    await click('#goalPlay')
    await run(1340)
    await p.emulateMedia({reducedMotion:'reduce'})
    // Chromium delivers the media change independently of the simulated clock.
    await p.waitForFunction(()=>document.getElementById('goalPlay').hidden)
    await run(100)
    await noMotion()
    assert.ok(await el('#goalPlay').isHidden())
    await run(2000)
    assert.equal(await seek(),'2')
    await press('End')
    assert.equal(await score(),'1 – 2')
    await noMotion()
    await click('#goalClose')
  })

  await t.test('Reduced motion, tied times, two-digit scores and stable narrow layouts',async()=>{
    const data=make(),f=data.save.history.matches[0]
    f.sides[0].score=10
    f.sides[1].score=0
    f.sides[0].name='긴 이름 테스트 축구 클럽'
    f.sides[1].name='아주 긴 이름의 선수단'
    f.goals=Array.from({length:10},(_,i)=>({side:0,minute:i>=8?90:12+6*i,added:i>=8?10:0,scorer:'Long name '.repeat(8)}))
    await load(data)
    for(const width of [320,480,760,1400]){
      await p.setViewportSize({width,height:width===1400?900:568})
      await click('#playGoals')
      await run(1000)
      assert.equal(await seek(),'0')
      assert.ok(await el('#goalPlay').isHidden())
      assert.equal(await el('#goalSeek').getAttribute('max'),'9')
      const layout=await p.evaluate(()=>{
        const height=document.querySelector('.board').offsetHeight
        for(let i=1;i<=9;i++){
          document.getElementById('goalNext').click()
          if(document.querySelector('.board').offsetHeight!==height)return 'height changed'
          for(const e of document.querySelectorAll('.board,.board-head,.scores,.final,.replay-controls,.replay-who,.replay-rail')){
            if(e.scrollWidth>e.clientWidth+1)return e.className
          }
        }
        return 'stable'
      })
      assert.equal(layout,'stable',String(width))
      assert.equal(await score(),'10 – 0')
      assert.match(await el('.final small').innerText(),/90\+10′ · 같은 시각 2골/)
      await noMotion()
      await click('#goalClose')
    }
    await p.emulateMedia({reducedMotion:'no-preference'})
  })

  await t.test('Changing match, data, page or visibility cancels the old playback',async()=>{
    const data=make()
    await load(data)
    await click('#playGoals')
    await run(500)
    await p.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'))})
    await noMotion()
    await p.evaluate(()=>{delete document.hidden;document.dispatchEvent(new Event('visibilitychange'))})
    await run(1700)
    assert.equal(await seek(),'1')
    await click('#goalPlay')
    await load(data)
    assert.equal(await score(),'1 – 2')
    assert.equal(await p.evaluate(()=>document.activeElement.id),'playGoals')
    await click('#playGoals')
    await run(500)
    await click('.game:nth-child(2)')
    await run(1600)
    assert.equal(await p.locator('#playGoals,.replay-controls').count(),0)
    assert.equal(await score(),'1 – 1')
    await click('.game')
    await click('#playGoals')
    await run(500)
    await click('[data-page=players]')
    await click('[data-page=match]')
    await run(1700)
    await noMotion()
    assert.equal(await score(),'1 – 2')
    const f=data.save.history.matches[0]
    f.sides[0].score=f.sides[1].score=0
    f.goals=[]
    await load(data)
    assert.equal(await p.locator('#playGoals,.replay-controls').count(),0)
    assert.equal(await score(),'0 – 0')
    assert.deepEqual(issues,[])
  })
})

test('Matchday editions, player collection, season map and broadcast',async t=>{
  const browser=await chromium.launch({executablePath:process.env.QA_BROWSER||undefined})
  t.after(()=>browser.close())
  const p=await browser.newPage({viewport:{width:1280,height:820},offline:true,reducedMotion:'no-preference'})
  p.setDefaultTimeout(10000)
  const issues=[]
  p.on('pageerror',e=>issues.push(e.message))
  p.on('request',r=>issues.push(r.url()))
  const data=snapshot(24)
  const games=data.save.history.matches
  for(const f of games)f.lineup=f.lineup.map(a=>({...a}))
  const f=games[0]
  f.sides[0].score=2
  f.goals=[{minute:12,side:1},{minute:66,side:0},{minute:90,added:3,side:0,scorer:'<Guest>'}]
  f.lineup[0].goals=2
  f.lineup[0].starting_role='ST'
  games[1].competition='Test <Cup>'
  games[2].competition='Test <Cup>'
  games[3].sides[1].score=4
  games[4].competition='Supercup'
  const $=s=>p.locator(s).first()
  const click=s=>$(s).evaluate(b=>b.click())
  const tab=n=>click('[data-edition='+n+']')
  const run=t=>p.clock.runFor(t)
  const load=v=>p.evaluate(d=>receive(d),v)
  const close=async()=>{
    await p.keyboard.press('Escape')
    await run(70)
    assert.ok(await $('#matchday').isHidden())
  }
  await p.clock.install()
  await p.setContent(page)
  await p.clock.pauseAt(new Date(await p.evaluate(()=>Date.now()+2500)))
  await load(data)
  await t.test('Opposite papers keep the same scoreboard and escape text',async()=>{
    await click('#playGoals')
    await click('#openMatchday')
    assert.equal(await p.locator('.replay-controls').count(),0)
    assert.ok(await $('#matchday').isVisible())
    assert.match(await $('.md-dateline').innerText(),/2024.11.02/)
    assert.match(await $('.md-sheet:not([inert]) h2').innerText(),/뒤집다/)
    assert.match(await $('.md-columns').innerText(),/<Guest>/)
    assert.equal(await p.locator('guest,cup').count(),0)
    await click('#mdFlip')
    assert.match(await $('.md-sheet:not([inert]) h2').innerText(),/놓친/)
    assert.deepEqual(await p.locator('.md-blockscore strong').allTextContents(),['2 – 1','2 – 1'])
    await close()
    assert.equal(await p.evaluate(()=>document.activeElement.id),'openMatchday')
  })

  await t.test('Tilt and turn a player card, including unused squad members',async()=>{
    await click('[data-page=players]')
    await click('button[data-select="uid-1"]')
    assert.equal(await $('.md-collect-name').textContent(),'가나다')
    assert.equal(await $('.md-tilt').getAttribute('data-finish'),'gold')
    assert.equal(await $('.md-card-stats b').textContent(),'2')
    await $('#mdCard').evaluate(b=>{
      const {left,top}=b.getBoundingClientRect()
      b.dispatchEvent(new PointerEvent('pointermove',{clientX:left+45,clientY:top+100}))
      b.click()
    })
    await run(30)
    assert.match(await $('.md-tilt').getAttribute('style'),/rotateY/)
    assert.equal(await $('#mdCard').getAttribute('aria-pressed'),'true')
    assert.match(await $('.md-verso').textContent(),/유효 슈팅/)
    assert.match(await $('#mdCard').getAttribute('aria-label'),/앞면 보기/)
    await click('#mdNext')
    assert.equal(await $('.md-collect-head b').textContent(),'미출전')
    assert.deepEqual(await p.locator('.md-card-stats b').allTextContents(),['—','—','—'])
    await tab('paper')
    await tab('cards')
    assert.equal(await $('.md-collect-name').textContent(),'Player B')
    await load(data)
    await close()
    assert.equal(await p.evaluate(()=>document.activeElement.dataset.select),'uid-1')
    await click('#profileName')
    assert.ok(await $('#mdCard').isVisible())
    await close()
    await click('[data-page=match]')
  })

  await t.test('Picking a stop updates other editions only and works in a narrow window',async()=>{
    const key=await $('.game[aria-pressed=true]').getAttribute('data-match')
    await click('#openMatchday')
    await p.setViewportSize({width:320,height:568})
    await tab('route')
    await run(100)
    assert.equal(await p.locator('.md-stop').count(),24)
    const inView=()=>$('.md-stop[aria-pressed=true]').evaluate(el=>{
      const p=el.parentElement.getBoundingClientRect(),q=el.getBoundingClientRect()
      return q.top>=p.top-1 && q.bottom<=p.bottom+1
    })
    assert.ok(await inView())
    await click('#mdBest')
    assert.match(await $('#mdTicket').innerText(),/연승/)
    await click('#mdLoss')
    assert.match(await $('#mdTicket').innerText(),/패배/)
    await $('.md-stop[aria-pressed=true]').focus()
    await p.keyboard.press('Home')
    assert.equal(await $('.md-stop[aria-pressed=true]').getAttribute('data-stop'),'0')
    assert.ok(await inView())
    await $('#mdLine').selectOption({label:'Supercup'})
    assert.ok(await $('#mdRide').isDisabled())
    await $('#mdLine').selectOption({label:'Test <Cup>'})
    const station=()=>$('.md-stop[aria-pressed=true]').getAttribute('data-stop')
    const start=await station()
    await click('#mdRide')
    assert.notEqual(await station(),start)
    await click('#mdRide')
    assert.equal(await station(),start)
    assert.ok(await inView())
    await click('#mdRead')
    assert.match(await $('.md-dateline').innerText(),/Test <Cup>/)
    await close()
    assert.equal(await $('.game[aria-pressed=true]').getAttribute('data-match'),key)
    await p.setViewportSize({width:1280,height:820})
  })

  await t.test('Ten-second clock, pause, chapter seek, replay and reduced motion',async()=>{
    await click('#openMatchday')
    await tab('news')
    const chapter=()=>$('.md-chapters [aria-pressed=true]').getAttribute('data-cut')
    assert.equal(await chapter(),'0')
    await run(2010)
    assert.equal(await chapter(),'1')
    assert.match(await $('.md-moment').innerText(),/90\+3′/)
    await click('#mdPlay')
    const stopped=await $('#mdSeek').inputValue()
    await run(1300)
    assert.equal(await $('#mdSeek').inputValue(),stopped)
    await click('#mdPlay')
    await run(3000)
    assert.equal(await chapter(),'2')
    await run(5200)
    assert.equal(await chapter(),'3')
    assert.equal(await $('#mdSeek').inputValue(),'10000')
    assert.equal(await $('#mdPlay').innerText(),'다시 보기')
    await click('#mdPlay')
    assert.equal(await chapter(),'0')
    await click('[data-cut="2"]')
    assert.equal(await $('#mdSeek').inputValue(),'4600')
    await $('#mdSeek').focus()
    await p.keyboard.press('Home')
    assert.equal(await chapter(),'0')
    await click('#mdPlay')
    await tab('route')
    await p.emulateMedia({reducedMotion:'reduce'})
    await click('#mdWatch')
    await run(2800)
    assert.equal(await $('#mdSeek').inputValue(),'0')
    await click('#mdPlay')
    await run(2300)
    assert.equal(await chapter(),'1')
    await tab('cards')
    await $('#mdCard').dispatchEvent('pointermove')
    assert.equal(await $('.md-tilt').getAttribute('style'),null)
    await close()
  })

  await t.test('Immediate reopen preserves the new view and reduced motion hides the tilt hint',async()=>{
    await p.evaluate(()=>{
      document.getElementById('openMatchday').click()
      document.getElementById('mdClose').click()
      document.getElementById('openMatchday').click()
      document.querySelector('[data-edition=cards]').click()
    })
    await run(90)
    assert.ok(await $('#mdCard').isVisible())
    assert.ok(await $('.md-motion-hint').isHidden())
    await $('#mdCard').focus()
    await p.keyboard.press('ArrowRight')
    assert.equal(await $('#mdPlayer').inputValue(),'1')
    await tab('route')
    await click('.md-stop')
    await tab('cards')
    assert.equal(await $('#mdPlayer').inputValue(),'0')
    await close()
  })

  await t.test('Long club names and a two-digit final score stay clear of broadcast captions',async()=>{
    const large=snapshot(1)
    const f=large.save.history.matches[0]
    Object.assign(f.sides[0],{name:'브라이턴 앤 호브 앨비언',score:11})
    Object.assign(f.sides[1],{name:'Borussia Mönchengladbach',score:10})
    Object.assign(f.lineup[0],{name:'Alexander Maximilian von Hohenstein',goals:3})
    f.goals=[]
    await load(large)
    await click('#openMatchday')
    await tab('news')
    await click('[data-cut="3"]')
    for(const [width,height] of [[320,568],[600,390],[1280,820]]){
      await p.setViewportSize({width,height})
      await run(40)
      const clear=await $('.md-ft').evaluate(el=>{
        const top=el.closest('.md-cut').querySelector('.md-banner').getBoundingClientRect().top
        return [...el.querySelectorAll('strong,b,.kit')].every(e=>e.getBoundingClientRect().bottom<=top)
      })
      assert.ok(clear,'Overlapping caption at '+width)
      assert.equal(await $('.md-ft strong').innerText(),'11 – 10')
    }
    await close()
    await load(data)
  })

  await t.test('Open issue survives refresh, missing matches only allow the player gallery',async()=>{
    await click('#openMatchday')
    const fresh=snapshot(0)
    await load(fresh)
    assert.equal(await $('.md-blockscore strong').innerText(),'2 – 1')
    await close()
    await click('[data-page=players]')
    await click('button[data-select="uid-1"]')
    assert.ok(await $('#mdCard').isVisible())
    assert.equal(await p.locator('[data-edition]:disabled').count(),3)
    assert.match(await $('.md-verso').textContent(),/저장 시점 CA/)
    await close()
    assert.deepEqual(issues,[])
  })
})
