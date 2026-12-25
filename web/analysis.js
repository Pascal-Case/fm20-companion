'use strict'

// Both the desktop view and the standalone report use these pure calculations.
const MatchAnalysis = (() => {
  const team = f => f.sides[f.us]
  const opponent = f => f.sides[1 - f.us]
  const key = f => `${team(f).id}/${f.date}/${f.id}`
  const playerKey = uid => `uid-${uid}`
  const total = (rows, value) => rows.reduce((n, row) => n + value(row), 0)

  // Fixtures arrive newest first. An ID distinguishes games but cannot order kickoffs.
  function scope(games, {league = '', venue = '', limit = 10} = {}, pinned = null) {
    const list = games.filter(g =>
      (!league || g.competition === league) && (venue === '' || g.us === Number(venue)))
    const chosen = pinned && list.find(g => key(g) === pinned)
    const fixture = chosen || list[0]
    const older = fixture ? list.filter(g => g.date < fixture.date) : []
    const sameDay = fixture ? list.filter(g => g !== fixture && g.date === fixture.date) : []
    const history = fixture ? [fixture, ...older] : []
    return {
      fixture, list, history, sameDay, pinned: chosen ? pinned : null,
      recent: history.slice(0, limit), prior: older.slice(0, limit)
    }
  }

  const metrics = [
    {id:'shots', label:'슈팅', field:'shots', group:'공격'},
    {id:'target', label:'유효 슈팅', field:'on_target', group:'공격'},
    {id:'goals', label:'득점', field:'score', group:'공격', unit:'골'},
    {id:'against', label:'허용 슈팅', field:'shots', against:true, group:'수비'},
    {id:'targetAgainst', label:'허용 유효 슈팅', field:'on_target', against:true, group:'수비'},
    {id:'conceded', label:'실점', field:'score', against:true, group:'수비', unit:'골'},
    {id:'passRate', label:'패스 성공률', field:'completed', denominator:'passes', group:'효율'},
    {id:'accuracy', label:'유효 슈팅률', field:'on_target', denominator:'shots', group:'효율'},
    {id:'conversion', label:'득점 / 슈팅', field:'score', denominator:'shots', group:'효율'}
  ]

  function scoreline(f) {
    const [home,away] = f.sides.map(s => s.score)
    const difference = team(f).score - opponent(f).score
    return {home,away,verdict:difference > 0 ? '승' : difference < 0 ? '패' : '무'}
  }

  function connection(reading, offline, now = Date.now()) {
    const r = reading
    const state = offline ? 'offline' : r?.state
    const collecting = state === 'collecting'
    const stale = collecting && now >= r.expires_unix_ms
    const online = collecting && !stale
    const visible = online && !!r.screen?.board
    const label = online ? 'FM 연결됨' : stale ? '갱신 지연' : ({
      paused:'FM 최소화', waiting:'FM 실행 대기', error:'화면 확인 필요',
      stopped:'수집 종료', snapshot:'한 번 읽기 완료', offline:'저장본 보기'
    })[state] || '연결 준비 중'
    const board = offline ? '오프라인' : !online ? '읽기 중지' : !visible ? '전광판 대기'
      : ['replay','unconfirmed','penalties'].includes(r.screen.kind) ? '기록 보류' : '전광판 감지'
    return {label,board,online,stale}
  }

  const fold = s => s.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/\s/g,'')

  function sample(fixture, metric) {
    const side = metric.against ? opponent(fixture) : team(fixture)
    const n = side[metric.field]
    const d = metric.denominator ? side[metric.denominator] : 1
    const reason = n == null || d == null ? '기록 미확인'
      : d === 0 ? (metric.denominator === 'shots' ? '슈팅 0회' : '패스 시도 0회') : ''
    const value = reason ? null : metric.denominator ? n * 100 / d : n
    return {fixture, n, d, value, reason}
  }

  function compare(scope, metric) {
    const current = sample(scope.fixture, metric)
    const samples = scope.prior.map(f => sample(f, metric))
    const valid = samples.filter(x => !x.reason)
    // Use a single population for the numerator and denominator. Never backfill gaps.
    const units = total(valid, x => x.d)
    const sum = total(valid, x => x.n)
    const average = units ? sum * (metric.denominator ? 100 : 1) / units : null
    const change = current.reason || average == null ? null : current.value - average
    return {current, samples, count:valid.length, sum, units, average, change}
  }

  // A rematch uses the entire snapshot, independent of the filtered averages.
  const validId = n => Number.isInteger(n) && n>0 && n<0xffffffff
  const knownClubs = f => f.sides.every(s=>validId(s.club_uid)) && team(f).club_uid!==opponent(f).club_uid
  function matchDate(d) {
    const ms=Date.parse(d+'T00:00:00Z')
    return Number.isFinite(ms) && new Date(ms).toISOString().slice(0,10)===d
  }
  function rematch(games,current) {
    if(!current || !knownClubs(current) || !validId(team(current).id))return {reason:'구단 ID 미확인'}
    if(!matchDate(current.date))return {reason:'경기일 미확인'}
    let previous=null,incomplete=false,tied=false
    for(const f of games){
      if(team(f).id!==team(current).id || f.date>=current.date)continue
      if(!knownClubs(f) || !matchDate(f.date)){incomplete=true;continue}
      if(team(f).club_uid!==team(current).club_uid || opponent(f).club_uid!==opponent(current).club_uid)continue
      if(!previous || f.date>previous.date){previous=f;tied=false}
      else if(f.date===previous.date && f.id!==previous.id)tied=true
    }
    if(!previous)return {reason:incomplete?'이전 구단 기록 미확인':'이전 맞대결 없음'}
    if(tied)return {reason:'맞대결 순서 미확인'}
    for(const match of [previous,current]){
      if(games.some(other=>other!==match && other.id===match.id && other.date===match.date &&
          team(other).id===team(match).id && JSON.stringify(other)!==JSON.stringify(match)))
        return {reason:'경기 기록 충돌'}
    }
    const stats=metrics.filter(m=>['shots','target','against','passRate'].includes(m.id)).map(m=>{
      const {current:now,average,change}=compare({fixture:current,prior:[previous]},m)
      const round=n=>n==null?null:Number(n.toFixed(1))
      return {label:m.label,rate:!!m.denominator,against:!!m.against,before:round(average),after:round(now.value),change:round(change)}
    })
    return {previous,current,incomplete,stats,lineup:compareStarters(previous,current)}
  }

  const roleLines=[['DL','DC','DR'],['WBL','DM','WBR'],['ML','MC','MR'],['AML','AMC','AMR'],['ST']]
  function starterRecords(f) {
    const rows=f.lineup||[],byUid=new Map()
    for(const p of rows){
      if(!validId(p.uid))continue
      // Neither of two conflicting appearances can be attributed safely.
      byUid.set(p.uid,byUid.has(p.uid) || (p.started && !p.played) ? null : p)
    }
    for(const [uid,p] of byUid)if(!p)byUid.delete(uid)
    const starters=[...byUid.values()].filter(p=>p.started)
    const complete=byUid.size===rows.length && starters.length===11
    const roles=f.formations?.[f.us]?.opening?.roles
    const allowed=roleLines.flat()
    const positioned=complete && Array.isArray(roles) && roles.length===10 && roles.every(r=>allowed.includes(r)) &&
      starters.map(p=>p.starting_role).sort().join('/')===['GK',...roles].sort().join('/')
    return {byUid,complete,positioned}
  }

  function compareStarters(previous,current) {
    const last=starterRecords(previous),now=starterRecords(current)
    const byUid=new Map()
    for(const uid of [...last.byUid.keys(),...now.byUid.keys()]){
      byUid.set(uid,{uid,before:last.byUid.get(uid),after:now.byUid.get(uid)})
    }
    const players=[...byUid.values()]
    if(!last.complete || !now.complete)return {players,shared:null,hasPitch:false}
    const shared=players.filter(p=>p.before?.started && p.after?.started)
    const onlyBefore=players.filter(p=>p.before?.started && !p.after?.started)
    const onlyAfter=[...now.byUid.values()].filter(p=>p.started && !last.byUid.get(p.uid)?.started).map(p=>byUid.get(p.uid))
    const hasPitch=last.positioned && now.positioned
    const moved=hasPitch?shared.filter(p=>p.before.starting_role!==p.after.starting_role):null
    return {players,shared,onlyBefore,onlyAfter,moved,hasPitch}
  }

  function uniqueNames(rows, field) {
    const names = new Map()
    for (const row of rows) {
      const name = row[field]
      names.set(name, names.has(name) ? null : row)
    }
    return names
  }

  function players(squad, save, scope, includeLinked=false) {
    const html = squad?.players || []
    const byName = uniqueNames(save?.players || [], 'name')
    const byLabel = uniqueNames(html, '이름')
    const roster = []
    const byUid = new Map()
    const saved = squad?.save_uids?.length ? uniqueNames(save?.players || [], 'uid') : null
    for (const [i,row] of html.entries()) {
      // Projected rows are ordered by their save UIDs. A namesake must never
      // take over a row after a signing or a change of squad.
      const match = saved?.get(squad.save_uids[i])
      const p = saved ? (match?.name===row['이름'] ? match : null)
        : byLabel.get(row['이름']) && byName.get(row['이름'])
      const uid = p?.uid
      const ca = p?.ca
      const profile = {
        key: uid == null ? `html-${roster.length}` : playerKey(uid),
        uid, name:row['이름'], html:row, position:row['포지션'], entries:[],
        ca, pa:p?.pa, teamId:p?.team_id, relation:p?.identity?.relation,
        change:p?.previous_ca != null && ca != null ? ca - p.previous_ca : null,
        base:ca != null && /^\d+$/.test(row['현재 기량']) ? ca - Number(row['현재 기량']) : null,
        growth:p?.pa != null && ca != null ? p.pa - ca : null
      }
      roster.push(profile)
      if (uid != null) byUid.set(uid, profile)
    }
    // Optional gallery rows come from the save, and must not be counted
    // as members of the exported squad or matched using a name alone.
    if (includeLinked) for (const p of save?.players || []) {
      if (p.identity?.baseline !== false || !validId(p.uid) || byUid.has(p.uid)) continue
      const profile = {key:playerKey(p.uid), uid:p.uid, name:p.name, entries:[],
        ca:p.ca, pa:p.pa, linked:p.identity.relation,
        change:p.previous_ca!=null ? p.ca-p.previous_ca : null}
      byUid.set(p.uid, profile)
      roster.push(profile)
    }
    const inRange = new Set(scope.recent)
    for (const g of scope.history) {
      for (const a of g.lineup) {
        if (!byUid.has(a.uid)) {
          const profile = {key:playerKey(a.uid), uid:a.uid, name:a.name, entries:[]}
          byUid.set(a.uid, profile)
          roster.push(profile)
        }
        byUid.get(a.uid).entries.push({g, a})
      }
    }
    for (const p of roster) {
      p.search = fold(p.name)
      const named = p.entries.filter(({g}) => inRange.has(g))
      const played = named.filter(({a}) => a.played)
      p.named = named.length
      p.starts = p.named ? played.filter(({a}) => a.started).length : null
      p.subs = p.named ? played.length - p.starts : null
      p.appearances = p.named ? played.length : null
      p.goals = p.named ? total(played, ({a}) => a.goals) : null
      p.assists = p.named ? total(played, ({a}) => a.assists) : null
    }
    return roster
  }

  // The save has no ordering within a minute. Update both sides together
  // at equal timestamps. Never infer a lead from the order of those rows.
  function goalFrames(f){
    if(!Array.isArray(f.goals) || !f.goals.length || f.sides?.length!==2)return []
    const frames=[]
    for(const goal of f.goals){
      if(!goal)return []
      const {minute,added=0,side}=goal
      if(!Number.isInteger(minute) || minute<1 || minute>150 ||
         !Number.isInteger(added) || added<0 || added>99 ||
         (side!==0 && side!==1))return []
      const prev=frames.at(-1)
      if(prev && (minute<prev.minute || minute===prev.minute && added<prev.added))return []
      if(prev && minute===prev.minute && added===prev.added)prev.goals.push(goal)
      else frames.push({minute,added,goals:[goal]})
    }
    const score=[0,0]
    let lastLeader=null
    for(const frame of frames){
      const side=frame.goals[0].side
      const tied=score[0]===score[1]
      for(const goal of frame.goals)score[goal.side]++
      frame.score=score.slice()
      frame.side=frame.goals.every(g=>g.side===side)?side:null
      if(frame.goals.length>1)frame.label='같은 시각 '+frame.goals.length+'골'
      else if(score[0]===score[1])frame.label='동점골'
      else if(tied && lastLeader===1-side)frame.label='역전골'
      else if(tied)frame.label=score[side]===1?'선제골':'앞서가는 골'
      else frame.label=score[side]>score[1-side]?'추가골':'추격골'
      if(score[0]!==score[1])lastLeader=score[0]>score[1]?0:1
    }
    return f.sides.every((s,i)=>s.score===score[i])?frames:[]
  }

  // Report only changes in the score that can be reconstructed from the save.
  // A single timestamp may contain two goals, so the story uses complete frames.
  function matchStory(f){
    const frames=goalFrames(f)
    const [home,away]=f.sides
    const winner=home.score===away.score?null:home.score>away.score?0:1
    const swing=winner===null?frames.at(-1):frames.findLast((step,i)=>{
      const previous=frames[i-1]?.score||[0,0]
      return step.score[winner]>step.score[1-winner] && previous[winner]<=previous[1-winner]
    })
    const time=swing?String(swing.minute)+(swing.added?'+'+swing.added:'')+'′':''
    const stats=[['유효 슈팅','on_target'],['슈팅','shots'],['패스 성공','completed']]
      .map(([name,k])=>({name,values:f.sides.map(s=>s[k])}))
    const metric=stats.find(x=>x.values.every(Number.isFinite) && x.values[0]!==x.values[1])
        ||stats.find(x=>x.values.every(Number.isFinite))||stats[1]
    const publication=new Date(f.date+'T00:00:00Z')
    publication.setUTCDate(publication.getUTCDate()+1)
    const issue=Number.isNaN(publication.getTime())?null:publication.toISOString().slice(0,10)
    function edition(side){
      const club=f.sides[side],other=f.sides[1-side]
      const diff=club.score-other.score
      const gap=Math.max(0,...frames.map(s=>s.score[1-side]-s.score[side]))
      const lead=Math.max(0,...frames.map(s=>s.score[side]-s.score[1-side]))
      const late=swing?.minute>=90 && swing.goals.length===1
      let headline
      if(diff>0)headline=gap?gap+'골 차를 뒤집다'
        :late?'90분 이후에 터진 결승골'
        :diff>=3?diff+'골 차 완승'
        :other.score===0?'무실점으로 거둔 승리':'끝내 웃었다, '+diff+'골 차 승리'
      else if(diff<0)headline=lead?lead+'골 앞서고도 놓친 승리'
        :late?'90분 이후에 내준 결승골'
        :club.score===0?'끝내 열리지 않은 골문':diff<=-3?'무너진 수비, '+other.score+'실점':'한 끗이 아쉬웠던 패배'
      else if(!club.score)headline=club.shots>0?'슈팅 '+club.shots+'번, 골은 없었다':'실점 없이 끝난 무승부'
      else headline=swing?.side===side?'따라붙었다, 값진 동점골':swing?.side===1-side?'마지막 동점골에 막힌 승리':'승부를 가르지 못한 '+club.score*2+'골'
      const star=side===f.us && f.lineup?.filter(p=>p.played && p.goals>=2 && p.goals<=club.score)
        .sort((a,b)=>b.goals-a.goals)[0]
      if(star && diff>0 && !gap)headline=star.name+' '+(star.goals===3?'해트트릭':star.goals+'골')+', '+diff+'골 차 승리'
      if(side!==f.us && !diff && !club.score)headline='실점은 없었지만, 득점도 없었다'
      let detail
      if(swing){
        const scorer=swing.goals[0].scorer
        const subject=swing.side===side?'우리 팀':'상대 팀'
        detail=time+' '+(swing.goals.length>1
          ?'양 팀 합계 '+swing.goals.length+'골이 같은 시각에 기록됐다.'
          :subject+'의 '+swing.label+(scorer?' ('+scorer+')':'')+'.')
        detail+=' 홈 기준 스코어는 '+swing.score.join('–')+'.'
      }else detail=club.score+other.score===0?'양 팀 모두 득점 없이 경기를 마쳤다.':'득점 순서를 확인할 수 없어 최종 점수만 실었다.'
      const numbers=[]
      if(Number.isFinite(club.shots))numbers.push('슈팅 '+club.shots+'회')
      if(Number.isFinite(club.on_target))numbers.push('유효 슈팅 '+club.on_target+'회')
      if(club.passes>0 && Number.isFinite(club.completed))numbers.push('패스 성공률 '+(club.completed*100/club.passes).toFixed(1)+'%')
      return {headline,detail,numbers:numbers.join(', ')||'세부 기록 미확인'}
    }
    return {issue,editions:[edition(0),edition(1)],stats,metric,swing,time,winner}
  }

  function seasonRoute(games){
    const sorted=[...games].sort((a,b)=>a.date.localeCompare(b.date))
    const lines=[...new Set(sorted.map(g=>g.competition))]
    let best=-1,run=0
    const stops=[]
    for(const [i,game] of sorted.entries()){
      const ambiguous=sorted[i-1]?.date===game.date || sorted[i+1]?.date===game.date
      const result=scoreline(game).verdict
      run=!ambiguous && result==='승'?run+1:0
      if(run>(stops[best]?.run||0))best=i
      stops.push({game,result,run,ambiguous,line:lines.indexOf(game.competition)})
    }
    return {stops,lines,best}
  }

  function phases(f,side){
    const timeline=f.formations?.[side]
    const rows=[],unassigned=[]
    if(!timeline?.opening)return {rows,unassigned,valid:false}
    rows.push({minute:0,shape:timeline.opening,tactic:side===f.us?f.tactics?.[0]:null})
    const changes=timeline.changes||[]
    rows.push(...changes.map(x=>({...x})))
    const rank=x=>x.minute*100+(x.added||0)
    const valid=!!timeline.reconciled && !!changes.length &&
      timeline.closing?.name===rows.at(-1).shape.name &&
      f.goals.every(g=>Number.isInteger(g.minute) && g.minute>=0 && (g.side===0 || g.side===1)) &&
      changes.every((x,i)=>Number.isInteger(x.minute) && x.minute>0 && rank(x)>=rank(rows[i])) &&
      f.sides.every((team,i)=>team.score===f.goals.filter(g=>g.side===i).length)
    if(!valid)return {rows,unassigned,valid}
    for(const row of rows)row.score=[0,0]
    for(const goal of f.goals){
      // A goal in or next to an estimated transition minute cannot be ordered reliably.
      if(changes.some(c=>Math.abs(c.minute-goal.minute)<=1)){
        unassigned.push(goal)
        continue
      }
      const period=rows.findLast(x=>rank(x)<=rank(goal))
      period.score[goal.side]++
    }
    return {rows,unassigned,valid}
  }

  function observedPhases(record,side){
    const points=record?.formations?.[side]||[]
    const end={clock:record?.clock,score:record?.score,observed_unix_ms:record?.last_seen_unix_ms,metrics:{}}
    for(const key of ['shots','on_target','possession']){
      const m=record?.[key]
      if(m && m.observed_unix_ms===end.observed_unix_ms)end.metrics[key]=m.values
    }
    const difference=(a,b)=>a && b && b.every((n,i)=>n>=a[i])?b.map((n,i)=>n-a[i]):null
    return points.map((point,i)=>{
      const next=points[i+1]||end
      const elapsed=next.observed_unix_ms>point.observed_unix_ms
      const diff=k=>elapsed?difference(point.metrics?.[k],next.metrics?.[k]):null
      return {point,until:next.clock,goals:elapsed?difference(point.score,next.score):null,
        shots:diff('shots'),target:diff('on_target'),possession:point.metrics?.possession}
    })
  }

  return {team, opponent, key, playerKey, scope, metrics, compare, rematch, roleLines, players, scoreline, connection, fold, goalFrames, matchStory, seasonRoute, phases, observedPhases}
})()

if (typeof module !== 'undefined') module.exports = MatchAnalysis
