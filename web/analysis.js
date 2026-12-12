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
    {id:'shots', label:'슈팅', field:'shots'},
    {id:'against', label:'허용 슈팅', field:'shots', against:true},
    {id:'target', label:'유효 슈팅', field:'on_target'},
    {id:'targetAgainst', label:'허용 유효 슈팅', field:'on_target', against:true},
    {id:'passRate', label:'패스 성공률', field:'completed', denominator:'passes'},
    {id:'accuracy', label:'유효 슈팅률', field:'on_target', denominator:'shots'},
    {id:'goals', label:'득점', field:'score'},
    {id:'conceded', label:'실점', field:'score', against:true},
    {id:'conversion', label:'득점 / 슈팅', field:'score', denominator:'shots'}
  ]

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
      const named = p.entries.filter(({g}) => inRange.has(g))
      const played = named.filter(({a}) => a.played)
      p.named = named.length
      p.starts = p.named ? played.filter(({a}) => a.started).length : null
      p.subs = p.named ? played.length - p.starts : null
      p.goals = p.named ? total(played, ({a}) => a.goals) : null
      p.assists = p.named ? total(played, ({a}) => a.assists) : null
    }
    return roster
  }

  return {team, opponent, key, playerKey, scope, metrics, compare, players}
})()

if (typeof module !== 'undefined') module.exports = MatchAnalysis
