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

  function uniqueNames(rows, field) {
    const names = new Map()
    for (const row of rows) {
      const name = row[field]
      names.set(name, names.has(name) ? null : row)
    }
    return names
  }

  function players(squad, save, scope) {
    const html = squad?.players || []
    const byName = uniqueNames(save?.players || [], 'name')
    const byLabel = uniqueNames(html, '이름')
    const roster = []
    const byUid = new Map()
    for (const row of html) {
      // HTML exports may omit UIDs. Only attach an unambiguous imported identity.
      const p = byLabel.get(row['이름']) && byName.get(row['이름'])
      const uid = p?.uid
      const ca = p?.ca
      const profile = {
        key: uid == null ? `html-${roster.length}` : playerKey(uid),
        uid, name:row['이름'], html:row, position:row['포지션'], entries:[],
        ca, pa:p?.pa, teamId:p?.team_id,
        change:p?.previous_ca != null && ca != null ? ca - p.previous_ca : null,
        base:ca != null && /^\d+$/.test(row['현재 기량']) ? ca - Number(row['현재 기량']) : null,
        growth:p?.pa != null && ca != null ? p.pa - ca : null
      }
      roster.push(profile)
      if (uid != null) byUid.set(uid, profile)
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

  return {team, opponent, key, playerKey, scope, metrics, compare, players, scoreline, connection, fold, goalFrames, phases, observedPhases}
})()

if (typeof module !== 'undefined') module.exports = MatchAnalysis
