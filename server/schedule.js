import { addDays, compareText, ensure, stateOf, requiredText } from './policy.js'
import { audit, byCode, operationsOf, ownedEvent } from './operations.js'

const overlaps = (a, b) => a.day === b.day && a.start < b.end && b.start < a.end
const confirmedIn = (program, code) => (program.registration?.entries ?? [])
  .filter(entry => entry.code === code && entry.status === 'Confirmed')
const seatsRequired = event => event.capacity * (event.format === 'Competition' ? 4 : 1)

export function sessionFor(program, code) {
  return byCode(operationsOf(program).sessions, code)
}

export function sessionView(program, session) {
  if (!session) return null
  const { judges, ...allocation } = session
  const venue = byCode(operationsOf(program).venues, session.venueCode)
  return { ...allocation, venueName: venue.name }
}

export function participantConflicts(program, code, members, candidate = sessionFor(program, code)) {
  if (!candidate) return []
  const ids = new Set(members.map(member => member.id))
  return operationsOf(program).sessions.filter(other => other.code !== code && overlaps(candidate, other)
    && confirmedIn(program, other.code).some(entry => entry.members.some(member => ids.has(member.id))))
    .map(other => other.code).sort(compareText)
}

export function venueInput(program, actor, code, input) {
  const { venues, sessions } = operationsOf(program)
  ensure(typeof code === 'string' && /^[A-Z0-9-]+$/.test(code) && !/[^A-Z0-9-]/.test(code), 'Enter an uppercase venue code.')
  const name = requiredText(input.name, 'Venue name')
  ensure(Number.isSafeInteger(input.seats) && input.seats > 0, 'Venue seats must be a positive whole number.')
  ensure(!venues.some(item => item.code !== code && item.name.toLowerCase() === name.toLowerCase()), 'This venue name is already in use.', 409)
  const current = byCode(venues, code)
  ensure(Boolean(current) === input.edit, current ? 'This venue code is already in use.' : 'Venue not found.', current ? 409 : 404)
  const affected = sessions.filter(session => session.venueCode === code
    && seatsRequired(program.events.find(event => event.code === session.code)) > input.seats)
  ensure(!affected.length, `Seat reduction conflicts with ${affected.map(session => session.code).join(', ')}.`, 409)
  const venue = { code, name, seats: input.seats }
  if (current) venues.splice(venues.indexOf(current), 1, venue)
  else venues.push(venue)
  audit(program, actor, null, current ? 'Venue updated' : 'Venue created', current, venue)
  return venue
}

export function validateAllocatedEvent(program, previous, updated) {
  const session = sessionFor(program, previous.code)
  if (!session) return
  ensure(updated.published && updated.format === previous.format,
    'An allocated event must retain its publication and format.', 409)
  const venue = byCode(operationsOf(program).venues, session.venueCode)
  ensure(seatsRequired(updated) <= venue.seats, `The allocation at ${venue.code} has insufficient seats.`, 409)
}

export function allocate(program, actor, code, input, availableJudges, auditActor = actor) {
  const event = ownedEvent(program, code, actor)
  const ops = operationsOf(program)
  const prior = sessionFor(program, code)
  ensure(!event.canceledAt, 'This event is canceled.', 409)
  ensure(Number.isInteger(input.version) && input.version === (prior?.version ?? 0),
    'This allocation has changed. Reload the current version before saving.', 409)
  const venue = byCode(ops.venues, input.venueCode)
  ensure(venue && venue.seats >= seatsRequired(event), `Select a venue with at least ${seatsRequired(event)} seats.`)
  const days = [0, 1, 2].map(offset => addDays(program.festival.firstDate, offset))
  ensure(days.includes(input.day), 'Choose one of the three festival days.')
  const timePattern = /^(?:(?:09|1[0-7]):(?:00|30)|18:00)$/
  ensure(typeof input.start === 'string' && typeof input.end === 'string' && input.start.length === 5 && input.end.length === 5
    && timePattern.test(input.start) && timePattern.test(input.end) && input.start < input.end,
  'Use increasing half-hour times from 09:00 to 18:00 PKT.')
  const judgeIds = input.judgeIds
  ensure(Array.isArray(judgeIds) && judgeIds.length === (event.format === 'Competition' ? 3 : 0)
    && new Set(judgeIds).size === judgeIds.length && judgeIds.every(id => availableJudges.some(judge => judge.id === id)),
  event.format === 'Competition' ? 'Select exactly three distinct judges.' : 'Workshops do not have judges.')
  const judges = judgeIds.map(id => availableJudges.find(judge => judge.id === id))
  if (ops.evaluations.some(item => item.code === code && item.versions.length)) {
    ensure(prior.judges.every(judge => judgeIds.includes(judge.id)), 'Judge assignments are fixed after the first submission.', 409)
  }
  const session = { code, venueCode: venue.code, day: input.day, start: input.start, end: input.end,
    judges, version: input.version + 1 }
  const conflicts = ops.sessions.filter(item => item.code !== code && overlaps(session, item))
  const venueClashes = conflicts.filter(item => item.venueCode === venue.code).map(item => item.code)
  const judgeClashes = conflicts.filter(item => item.judges.some(judge => judgeIds.includes(judge.id))).map(item => item.code)
  const participantClashes = participantConflicts(program, code, confirmedIn(program, code).flatMap(entry => entry.members), session)
  const errors = [['Venue', venueClashes], ['Assigned judge', judgeClashes], ['Confirmed participant', participantClashes]]
    .filter(([, codes]) => codes.length).map(([label, codes]) => `${label} conflicts with ${codes.join(', ')}`)
  ensure(!errors.length, errors.join('. '), 409)
  const moved = !prior || ['venueCode', 'day', 'start', 'end'].some(key => prior[key] !== session[key])
  ensure(!moved || !byCode(ops.attendance, code), 'Attendance has locked the venue and session.', 409)
  if (prior) ops.sessions.splice(ops.sessions.indexOf(prior), 1, session)
  else ops.sessions.push(session)
  audit(program, auditActor, code, prior ? moved ? 'Session moved' : 'Judges updated' : 'Session allocated', prior, session)
  return { session, moved, first: !prior }
}

export function availableProgram(program, query, events) {
  const ops = operationsOf(program)
  const scheduled = []
  const unscheduled = []
  for (const event of events.filter(item => item.published)) {
    const allocation = sessionView(program, sessionFor(program, event.code))
    const card = { code: event.code, title: event.title, format: event.format, allocation,
      state: stateOf(event, program.festival?.clock), vacancies: event.vacancies }
    if (!allocation) unscheduled.push(card)
    else if ((!query.day || query.day === allocation.day) && (!query.venue || query.venue === allocation.venueCode)) scheduled.push(card)
  }
  scheduled.sort((a, b) => compareText(a.allocation.day, b.allocation.day) || compareText(a.allocation.start, b.allocation.start)
    || compareText(a.code, b.code))
  unscheduled.sort((a, b) => compareText(a.code, b.code))
  const days = program.festival ? [0, 1, 2].map(offset => addDays(program.festival.firstDate, offset)) : []
  return { scheduled, unscheduled, days, venues: ops.venues, festival: program.festival }
}
