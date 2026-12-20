import { randomUUID } from 'node:crypto'
import { ensure, requiredText } from './policy.js'
import { activeEvent, audit, byCode, clockMillis, operationsOf, ownedEvent, roundFraction } from './operations.js'
import { isSettled } from './finance.js'
import { entryNotices, notice } from './registration.js'
import { sessionFor, sessionView } from './schedule.js'

export const CRITERIA = ['Design', 'Execution', 'Impact']
const weights = { Design: 45, Execution: 35, Impact: 20 }
const eligibleRows = attendance => attendance?.eligibility?.filter(item => item.eligible) ?? []
const currentRank = (ops, code) => byCode(ops.rankings, code)?.versions.at(-1)

export function attendanceView(program, code, actor) {
  const event = ownedEvent(program, code, actor)
  const ops = operationsOf(program)
  const record = byCode(ops.attendance, code)
  const session = sessionFor(program, code)
  const entries = record?.roster ?? (program.registration?.entries ?? [])
    .filter(entry => entry.code === code && entry.status === 'Confirmed')
    .map(({ id, members, captain, teamName, sequence }) => ({ id, members, captain, teamName, sequence }))
  const eligible = eligibleRows(record)
  const submitted = ops.evaluations.filter(item => item.code === code && item.versions.length)
  return {
    event: { code, title: event.title, format: event.format, canceledAt: event.canceledAt, closing: event.closing },
    festival: program.festival, session: sessionView(program, session), status: record?.status ?? 'Not opened',
    entries: entries.map(item => ({ ...item, settled: isSettled(program, item.id) })),
    decisions: record?.decisions ?? [], eligibility: record?.eligibility ?? [],
    publication: currentRank(ops, code)?.version ?? null,
    evaluationsComplete: eligible.length > 0 && eligible.every(row =>
      session.judges.every(judge => submitted.some(item => item.entryId === row.entryId && item.judgeId === judge.id))),
  }
}

function activeOwned(program, code, actor) {
  const event = ownedEvent(program, code, actor)
  ensure(!event.canceledAt, 'This event is canceled.', 409)
  return event
}

export function openAttendance(program, actor, code) {
  const event = activeOwned(program, code, actor)
  const data = attendanceView(program, code, actor)
  ensure(data.session && program.festival.clock >= event.closing, 'Attendance requires a scheduled event with closed registration.', 409)
  ensure(data.status === 'Not opened', 'Attendance has already opened.', 409)
  const record = { code, status: 'Open', openedAt: program.festival.clock, decisions: [],
    roster: data.entries.map(({ settled, ...item }) => item), eligibility: [] }
  operationsOf(program).attendance.push(record)
  audit(program, actor, code, 'Attendance opened', null, record)
  return attendanceView(program, code, actor)
}

export function recordAttendance(program, actor, code, input) {
  const event = activeOwned(program, code, actor)
  const attendance = byCode(operationsOf(program).attendance, code)
  ensure(attendance?.status === 'Open', 'Attendance must be open and not final.', 409)
  ensure(Array.isArray(input.decisions), 'Supply attendance decisions.')
  const keys = new Set()
  const before = structuredClone(attendance)
  for (const item of input.decisions) {
    ensure(item && ['Present', 'Absent'].includes(item.decision), 'Choose Present or Absent.')
    const entry = attendance.roster.find(row => row.id === item.entryId)
    ensure(entry?.members.some(member => member.id === item.memberId), 'That member is not on the attendance roster.')
    const key = `${item.entryId}/${item.memberId}`
    ensure(!keys.has(key), 'A roster member was listed twice.')
    keys.add(key)
    ensure(item.decision !== 'Present' || isSettled(program, item.entryId), 'Only fully settled entries may be marked present.', 409)
    const prior = attendance.decisions.find(row => row.entryId === item.entryId && row.memberId === item.memberId)
    if (prior) prior.decision = item.decision
    else attendance.decisions.push({ entryId: item.entryId, memberId: item.memberId, decision: item.decision })
  }
  if (input.finalize === true) {
    ensure(attendance.decisions.length === attendance.roster.reduce((count, entry) => count + entry.members.length, 0),
      'Every confirmed member must have an attendance decision.', 409)
    attendance.status = 'Final'
    attendance.finalizedAt = program.festival.clock
    if (event.format === 'Competition') attendance.eligibility = attendance.roster.map(entry => {
      const present = attendance.decisions.filter(item => item.entryId === entry.id && item.decision === 'Present')
      const captainPresent = present.some(item => item.memberId === entry.captain.id)
      const required = Math.ceil(entry.members.length * 3 / 4)
      const eligible = captainPresent && present.length >= required
      const reason = eligible ? null : !captainPresent ? 'The recorded captain was absent.'
        : `Only ${present.length} of the required ${required} members were present.`
      return { entryId: entry.id, captain: entry.captain, teamName: entry.teamName, members: entry.members,
        sequence: entry.sequence, present: present.length, required, eligible, reason }
    })
  }
  audit(program, actor, code, input.finalize === true ? 'Attendance finalized' : 'Attendance saved', before, attendance)
  return attendanceView(program, code, actor)
}

function judgeContext(program, code, actor) {
  activeEvent(program, code)
  const session = sessionFor(program, code)
  ensure(session?.judges.some(judge => judge.id === actor.id), 'This competition is not assigned to you.', 403)
  return session
}

export function judgeView(program, actor) {
  const ops = operationsOf(program)
  return { festival: program.festival, competitions: ops.sessions.filter(session => session.judges.some(judge => judge.id === actor.id))
    .map(session => {
      const attendance = byCode(ops.attendance, session.code)
      return { code: session.code, title: program.events.find(item => item.code === session.code).title,
        session: sessionView(program, session), attendance: attendance?.status ?? 'Not opened',
        published: Boolean(currentRank(ops, session.code)),
        teams: eligibleRows(attendance).map(({ entryId, teamName }) => ({ entryId, teamName })),
        evaluations: ops.evaluations.filter(item => item.code === session.code && item.judgeId === actor.id) }
    }) }
}

export function evaluate(program, actor, code, entryId, input) {
  judgeContext(program, code, actor)
  const ops = operationsOf(program)
  const attendance = byCode(ops.attendance, code)
  ensure(attendance?.status === 'Final' && eligibleRows(attendance).some(row => row.entryId === entryId),
    'Scores may be entered only for eligible teams after attendance is final.', 409)
  ensure(!currentRank(ops, code), 'Published results are locked.', 409)
  ensure(input.scores && typeof input.scores === 'object' && typeof input.submit === 'boolean', 'Supply scores and a submission decision.')
  const scores = {}
  for (const criterion of CRITERIA) {
    const value = input.scores[criterion]
    if (value === null || value === undefined) {
      ensure(!input.submit, `Enter a score for ${criterion}.`)
      continue
    }
    ensure(Number.isInteger(value) && value >= 0 && value <= 100, `${criterion} must be a whole score from 0 through 100.`)
    scores[criterion] = value
  }
  let evaluation = ops.evaluations.find(item => item.code === code && item.entryId === entryId && item.judgeId === actor.id)
  if (!evaluation) {
    evaluation = { code, entryId, judgeId: actor.id, draft: null, versions: [] }
    ops.evaluations.push(evaluation)
  }
  if (input.submit) {
    evaluation.versions.push({ author: actor, at: program.festival.clock, scores, version: evaluation.versions.length + 1 })
    evaluation.draft = null
  } else {
    evaluation.draft = { scores, at: program.festival.clock }
  }
  return evaluation
}

export function rankTeams(teams) {
  return teams.map(team => {
    const numerator = CRITERIA.reduce((sum, key) => sum + weights[key] * team.sums[key], 0)
    const criteria = Object.fromEntries(CRITERIA.map(key => [key, roundFraction(team.sums[key] * 100, 3)]))
    return { ...team, numerator, criteria, score: roundFraction(numerator, 3) }
  }).sort((a, b) => b.numerator - a.numerator || b.sums.Design - a.sums.Design || a.sequence - b.sequence)
    .map((team, index) => ({ ...team, rank: index + 1 }))
}

export function publishResults(program, actor, code) {
  const event = activeOwned(program, code, actor)
  ensure(event.format === 'Competition', 'Only competitions have results.')
  const ops = operationsOf(program)
  const data = attendanceView(program, code, actor)
  ensure(!data.publication, 'Results have already been published.', 409)
  ensure(data.status === 'Final' && data.evaluationsComplete,
    'At least one team must qualify and every eligible team needs three submitted evaluations.', 409)
  const session = sessionFor(program, code)
  const rows = data.eligibility.filter(item => item.eligible).map(({ entryId, teamName, sequence }) => {
    const submissions = session.judges.map(judge => ops.evaluations
      .find(item => item.code === code && item.entryId === entryId && item.judgeId === judge.id).versions.at(-1).scores)
    const sums = Object.fromEntries(CRITERIA.map(key => [key, submissions.reduce((sum, scores) => sum + scores[key], 0)]))
    return { entryId, teamName, sequence, sums }
  })
  const ranking = { version: 1, at: program.festival.clock, rows: rankTeams(rows) }
  ops.rankings.push({ code, versions: [ranking] })
  for (const team of data.eligibility.filter(item => item.eligible)) {
    entryNotices(program.registration, { ...team, id: team.entryId, code }, 'Results published', ranking.at)
  }
  audit(program, actor, code, 'Results published', null, ranking)
  return { version: 1 }
}

function appealDeadline(first) {
  return new Date(clockMillis(first.at) + 12 * 60 * 60 * 1000).toISOString().slice(0, 16)
}

export function publicResults(program, code, version) {
  const ops = operationsOf(program)
  const competitions = ops.rankings.map(item => ({ code: item.code, title: program.events.find(event => event.code === item.code).title }))
  if (!code) return { competitions }
  const published = byCode(ops.rankings, code)
  ensure(published, 'No published results for this competition.', 404)
  const ranking = version === undefined ? published.versions.at(-1) : published.versions.find(item => item.version === Number(version))
  ensure(ranking, 'Publication version not found.', 404)
  return { competitions, versions: published.versions.map(({ version: number, at }) => ({ version: number, at })),
    ranking: { version: ranking.version, at: ranking.at, rows: ranking.rows.map(({ teamName, criteria, rank, score }) => ({ teamName, criteria, rank, score })) } }
}

export function participantResults(program, actor) {
  const ops = operationsOf(program)
  return ops.attendance.flatMap(attendance => {
    const eligibility = attendance.eligibility.filter(team => team.members.some(member => member.id === actor.id))
    const published = byCode(ops.rankings, attendance.code)
    return eligibility.map(team => ({
      code: attendance.code, teamName: team.teamName, eligible: team.eligible, reason: team.reason,
      ranking: published?.versions.at(-1).rows.find(row => row.entryId === team.entryId),
      appeal: ops.appeals.find(item => item.entryId === team.entryId),
      deadline: published && appealDeadline(published.versions[0]),
      canAppeal: team.eligible && Boolean(published) && team.captain.id === actor.id
        && program.festival.clock < appealDeadline(published.versions[0]) && !ops.appeals.some(item => item.entryId === team.entryId),
    }))
  })
}

export function challenge(program, actor, code, input) {
  const ops = operationsOf(program)
  const published = byCode(ops.rankings, code)
  ensure(published && program.festival.clock < appealDeadline(published.versions[0]), 'The appeal window is closed.', 409)
  const team = eligibleRows(byCode(ops.attendance, code)).find(item => item.captain.id === actor.id)
  ensure(team && published.versions[0].rows.some(row => row.entryId === team.entryId),
    'Only the recorded captain of a ranked team may appeal.', 403)
  ensure(!ops.appeals.some(item => item.entryId === team.entryId), 'This team already challenged a criterion.', 409)
  ensure(CRITERIA.includes(input.criterion), 'Choose a criterion.')
  const record = { id: randomUUID(), code, entryId: team.entryId, teamName: team.teamName, appellant: actor,
    criterion: input.criterion, grounds: requiredText(input.grounds, 'Appeal grounds', 2000),
    filedAt: program.festival.clock, status: 'Pending', filedAgainst: published.versions.at(-1).version }
  ops.appeals.push(record)
  audit(program, actor, code, 'Appeal filed', null, record)
  return record
}

export function ruleAppeal(program, actor, id, input) {
  const ops = operationsOf(program)
  const appeal = ops.appeals.find(item => item.id === id)
  ensure(appeal?.status === 'Pending', 'This appeal no longer awaits a ruling.', 409)
  const published = byCode(ops.rankings, appeal.code)
  const current = published.versions.at(-1)
  ensure(input.version === current.version, 'The ranking has changed. Review the current version before ruling.', 409)
  ensure(['Accepted', 'Rejected'].includes(input.decision), 'Choose Accept or Reject.')
  const reason = requiredText(input.reason, 'Ruling reason', 2000)
  const certified = input.certifiedScore
  const before = structuredClone(appeal)
  const recipients = new Set([appeal.appellant.id])
  if (input.decision === 'Accepted') {
    const disputed = current.rows.find(row => row.entryId === appeal.entryId)
    ensure(Number.isInteger(certified) && certified >= 0 && certified <= 100 && certified * 3 !== disputed.sums[appeal.criterion],
      'Enter a different certified whole score from 0 to 100.')
    const next = { version: current.version + 1, at: program.festival.clock, appealId: id, rows: rankTeams(current.rows.map(row =>
      row.entryId === appeal.entryId ? { ...row, sums: { ...row.sums, [appeal.criterion]: certified * 3 } } : row)) }
    published.versions.push(next)
    const attendance = byCode(ops.attendance, appeal.code)
    for (const row of next.rows) {
      const old = current.rows.find(item => item.entryId === row.entryId)
      if (old.rank !== row.rank || old.score !== row.score) {
        for (const member of attendance.eligibility.find(team => team.entryId === row.entryId).members) recipients.add(member.id)
      }
    }
    audit(program, actor, appeal.code, 'Ranking republished', current, next)
  }
  Object.assign(appeal, { status: input.decision, reason, ruledAt: program.festival.clock, ruledBy: actor,
    reviewedVersion: current.version, resultingVersion: published.versions.at(-1).version,
    certifiedScore: input.decision === 'Accepted' ? certified : null })
  for (const recipient of recipients) notice(program.registration, recipient, `Appeal ${appeal.status.toLowerCase()}`,
    appeal.ruledAt, { code: appeal.code, teamName: appeal.teamName, entryId: appeal.entryId, reason })
  audit(program, actor, appeal.code, 'Appeal ruled', before, appeal)
  return appeal
}
