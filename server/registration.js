import { randomUUID } from 'node:crypto'
import { compareText, ensure, requiredText, stateOf } from './policy.js'
import { ensureInvoice, voidInvoice } from './finance.js'
import { participantConflicts } from './schedule.js'

export const ENTRY_LIMIT = 3
const TEAM_LIMIT = 4
const active = entry => ['Confirmed', 'Waiting'].includes(entry.status)
const pending = invitation => invitation.status === 'Pending'

export const registrationOf = program => program.registration ?? {
  teams: [], entries: [], invitations: [], notices: [], sequence: 0,
}

export const memberOf = user => ({ id: user._id.toString(), name: user.name })
const includesMember = (record, id) => record.members.some(member => member.id === id)
const teamFor = (registration, code, userId) =>
  registration.teams.find(team => team.code === code && includesMember(team, userId))

function eventFor(program, code) {
  const event = program.events.find(record => record.code === code)
  ensure(event?.published, 'Published event not found.', 404)
  return event
}

function openEvent(program, code) {
  const event = eventFor(program, code)
  ensure(stateOf(event, program.festival.clock) === 'Open', 'Registration is not open for this event.', 409)
  return event
}

function competition(program, code) {
  const event = openEvent(program, code)
  ensure(event.format === 'Competition', 'Teams are available for competitions only.', 409)
}

function getTeam(registration, id) {
  const team = registration.teams.find(record => record.id === id)
  ensure(team, 'Team not found.', 404)
  return team
}

function captainOf(registration, id, actor) {
  const team = getTeam(registration, id)
  ensure(team.captain.id === actor.id, 'Only the team captain can take this action.', 403)
  return team
}

function requireUnlocked(team) {
  ensure(!team.activeEntryId, 'This team roster and captaincy are locked by an active entry.', 409)
}

export function notice(registration, recipientId, action, at, { code, teamId, teamName, entryId, invitationId, reason }) {
  registration.notices.push({ id: randomUUID(), recipientId, action, at, code, teamId, teamName, entryId, invitationId, reason, read: false })
}

export function entryNotices(registration, entry, action, at) {
  for (const member of entry.members) notice(registration, member.id, action, at, { ...entry, entryId: entry.id })
}

function resolveInvitation(registration, invitation, status, at, captain = invitation.sender) {
  invitation.status = status
  invitation.resolvedAt = at
  const recipient = ['Accepted', 'Declined'].includes(status) ? captain : invitation.recipient
  notice(registration, recipient.id, `Invitation ${status.toLowerCase()}`, at, { ...invitation, invitationId: invitation.id })
}

function expireInvitations(registration, at, matches) {
  for (const invitation of registration.invitations.filter(item => pending(item) && matches(item))) {
    resolveInvitation(registration, invitation, 'Expired', at)
  }
}

export function createTeam(program, registration, actor, code, name) {
  competition(program, code)
  ensure(!teamFor(registration, code, actor.id), 'You already belong to a team in this competition.', 409)
  const team = { id: randomUUID(), code, name: requiredText(name, 'Team name'), captain: actor, members: [actor], activeEntryId: null }
  registration.teams.push(team)
  expireInvitations(registration, program.festival.clock, item => item.code === code && item.recipient.id === actor.id)
  return team
}

export function inviteMember(program, registration, actor, teamId, recipient) {
  const team = captainOf(registration, teamId, actor)
  competition(program, team.code)
  requireUnlocked(team)
  ensure(recipient, 'No registered participant has that email.', 404)
  ensure(!teamFor(registration, team.code, recipient.id), 'This participant already belongs to a team in this competition.', 409)
  ensure(team.members.length < TEAM_LIMIT, 'The team already has four accepted members.', 409)
  ensure(!registration.invitations.some(item => pending(item) && item.teamId === teamId && item.recipient.id === recipient.id),
    'This participant already has a pending invitation to your team.', 409)
  const at = program.festival.clock
  const invitation = { id: randomUUID(), teamId, teamName: team.name, code: team.code, sender: actor, recipient, at, status: 'Pending' }
  registration.invitations.push(invitation)
  notice(registration, recipient.id, 'Invitation received', at, { ...invitation, invitationId: invitation.id })
  return invitation
}

export function answerInvitation(program, registration, actor, id, decision) {
  const invitation = registration.invitations.find(item => item.id === id)
  ensure(invitation, 'Invitation not found.', 404)
  const team = getTeam(registration, invitation.teamId)
  ensure(['Accepted', 'Declined', 'Revoked'].includes(decision), 'Choose Accept, Decline or Revoke.')
  if (decision === 'Revoked') {
    ensure(team.captain.id === actor.id, 'Only the current team captain may revoke this invitation.', 403)
  } else {
    ensure(invitation.recipient.id === actor.id, 'Only the invitee may answer this invitation.', 403)
  }
  competition(program, team.code)
  requireUnlocked(team)
  ensure(pending(invitation), 'That invitation is no longer pending.', 409)
  if (decision === 'Accepted') {
    ensure(!teamFor(registration, team.code, actor.id), 'You already belong to a team in this competition.', 409)
    ensure(team.members.length < TEAM_LIMIT, 'The team already has four accepted members.', 409)
    team.members.push(actor)
  }
  const at = program.festival.clock
  resolveInvitation(registration, invitation, decision, at, team.captain)
  if (decision === 'Accepted') {
    expireInvitations(registration, at, item => item.code === team.code && item.recipient.id === actor.id)
  }
  return invitation
}

export function changeMembership(program, registration, actor, id, successorId) {
  const team = getTeam(registration, id)
  ensure(includesMember(team, actor.id), 'Only accepted members can change their membership.', 403)
  competition(program, team.code)
  requireUnlocked(team)
  if (successorId !== undefined) {
    ensure(team.captain.id === actor.id, 'Only the current captain may transfer leadership.', 403)
    const successor = team.members.find(member => member.id === successorId && member.id !== actor.id)
    ensure(successor, 'Choose another accepted member as captain.')
    team.captain = successor
  } else {
    ensure(team.captain.id !== actor.id, 'Transfer captaincy before leaving the team.', 409)
    team.members = team.members.filter(member => member.id !== actor.id)
  }
  return team
}

function allowanceUsed(registration) {
  const used = new Map()
  for (const entry of registration.entries.filter(item => item.status === 'Confirmed')) {
    for (const member of entry.members) used.set(member.id, (used.get(member.id) ?? 0) + 1)
  }
  return used
}

const blockers = (entry, used) => entry.members.filter(member => (used.get(member.id) ?? 0) >= ENTRY_LIMIT)
const occupancy = (registration, code) => registration.entries.filter(entry => entry.code === code && entry.status === 'Confirmed').length
const queue = (registration, code) => registration.entries.filter(entry => entry.code === code && entry.status === 'Waiting')
  .sort((a, b) => compareText(a.division, b.division) || a.sequence - b.sequence)

export function entrySummary(event, registration, userId) {
  const occupied = occupancy(registration, event.code)
  const position = queue(registration, event.code)
  const entries = userId ? registration.entries.filter(entry => entry.code === event.code && includesMember(entry, userId)) : []
  return {
    occupancy: occupied,
    vacancies: event.capacity - occupied,
    queueSize: position.length,
    personal: entries.find(active) ?? entries.at(-1) ?? null,
  }
}

export function settleWaiting(program, registration) {
  const used = allowanceUsed(registration)
  const at = program.festival.clock
  const events = program.events.filter(event => stateOf(event, at) === 'Open').sort((a, b) => compareText(a.code, b.code))
  for (const event of events) {
    let vacancies = event.capacity - occupancy(registration, event.code)
    for (const entry of queue(registration, event.code)) {
      if (vacancies === 0) break
      if (blockers(entry, used).length) continue
      if (participantConflicts(program, event.code, entry.members).length) continue
      entry.status = 'Confirmed'
      entry.confirmedAt = at
      ensureInvoice(program, entry, event)
      vacancies--
      for (const member of entry.members) used.set(member.id, (used.get(member.id) ?? 0) + 1)
      entryNotices(registration, entry, 'Promoted from waiting list', at)
    }
  }
}

export function submitEntry(program, registration, actor, division, code, teamId) {
  const event = openEvent(program, code)
  let team
  if (event.format === 'Competition') {
    team = captainOf(registration, teamId, actor)
    ensure(team.code === code, 'Select a team from this competition.', 409)
    requireUnlocked(team)
    ensure(team.members.length >= 2 && team.members.length <= TEAM_LIMIT, 'A competition team needs two to four accepted members.', 409)
  } else {
    ensure(!teamId, 'Workshop entries are individual.')
  }
  const members = team ? [...team.members] : [actor]
  ensure(!registration.entries.some(entry => entry.code === code && active(entry)
    && members.some(member => includesMember(entry, member.id))),
  'A member already has an active entry in this event.', 409)
  settleWaiting(program, registration)
  const hasPlace = occupancy(registration, code) < event.capacity
  const blocked = blockers({ members }, allowanceUsed(registration))
  ensure(!hasPlace || !blocked.length, `Confirmed entry limit reached for ${blocked.map(member => member.name).join(', ')}.`, 409)
  if (hasPlace) {
    const conflicts = participantConflicts(program, code, members)
    ensure(!conflicts.length, `The entry conflicts with confirmed sessions for ${conflicts.join(', ')}.`, 409)
  }
  const submittedAt = program.festival.clock
  const entry = {
    id: randomUUID(), code, members, captain: team?.captain ?? null, teamId: team?.id ?? null,
    teamName: team?.name ?? null, division, submittedAt, confirmedAt: hasPlace ? submittedAt : null,
    status: hasPlace ? 'Confirmed' : 'Waiting', sequence: ++registration.sequence,
  }
  registration.entries.push(entry)
  if (hasPlace) ensureInvoice(program, entry, event)
  if (team) {
    team.activeEntryId = entry.id
    expireInvitations(registration, submittedAt, item => item.teamId === team.id)
  }
  entryNotices(registration, entry, hasPlace ? 'Entry confirmed' : 'Joined waiting list', submittedAt)
  return entry
}

function unlock(registration, entry) {
  if (entry.teamId) getTeam(registration, entry.teamId).activeEntryId = null
}

export function withdrawEntry(program, registration, actor, role, id, reason) {
  const entry = registration.entries.find(item => item.id === id)
  ensure(entry, 'Entry not found.', 404)
  const event = eventFor(program, entry.code)
  const owner = role === 'organizer' && event.ownerId === actor.id
  const entrant = role === 'participant' && (entry.captain?.id ?? entry.members[0].id) === actor.id
  ensure(owner || entrant, 'Only the entrant, recorded captain or event owner may withdraw this entry.', 403)
  if (entry.status === 'Withdrawn') return { entry, unchanged: true }
  ensure(active(entry), 'This entry is no longer active.', 409)
  openEvent(program, entry.code)
  entry.reason = owner ? requiredText(reason, 'Withdrawal reason', 1000) : null
  entry.status = 'Withdrawn'
  entry.withdrawnAt = program.festival.clock
  unlock(registration, entry)
  if (entry.confirmedAt) ensureInvoice(program, entry, event)
  voidInvoice(program, entry, { ...actor, role }, owner, entry.reason ?? 'Voluntary withdrawal')
  entryNotices(registration, entry, 'Entry withdrawn', entry.withdrawnAt)
  settleWaiting(program, registration)
  return { entry }
}

export function closeRegistrations(program, nextClock) {
  const registration = registrationOf(program)
  const closing = program.events.filter(event =>
    event.published && program.festival.clock < event.closing && event.closing <= nextClock)
    .sort((a, b) => compareText(a.closing, b.closing) || compareText(a.code, b.code))
  for (const event of closing) {
    for (const entry of queue(registration, event.code)) {
      entry.status = 'Expired'
      entry.expiredAt = event.closing
      unlock(registration, entry)
      entryNotices(registration, entry, 'Waiting list expired', event.closing)
    }
    expireInvitations(registration, event.closing, item => item.code === event.code)
  }
  return registration
}

export function cancelRegistrations(program, actor, event, reason) {
  const registration = registrationOf(program)
  const at = program.festival.clock
  const notified = new Set()
  for (const entry of registration.entries.filter(item => item.code === event.code)) {
    if (entry.confirmedAt) ensureInvoice(program, entry, event)
    const changed = voidInvoice(program, entry, actor, true, reason)
    const wasActive = active(entry)
    if (wasActive) {
      entry.status = 'Withdrawn'
      entry.reason = reason
      entry.withdrawnAt = at
      unlock(registration, entry)
    }
    if (wasActive || changed) {
      for (const member of entry.members) {
        if (notified.has(member.id)) continue
        notified.add(member.id)
        notice(registration, member.id, 'Event canceled', at, { ...entry, entryId: entry.id, reason })
      }
    }
  }
  expireInvitations(registration, at, item => item.code === event.code)
  program.registration = registration
  settleWaiting(program, registration)
}

export function participantRegistration(program, id) {
  const registration = registrationOf(program)
  const { teams, entries, invitations, notices } = registration
  const mine = notices.filter(item => item.recipientId === id).reverse()
  return {
    festival: program.festival,
    events: program.events.filter(event => event.published).sort((a, b) => compareText(a.code, b.code)).map(event => ({
      code: event.code, title: event.title, format: event.format, capacity: event.capacity,
      state: stateOf(event, program.festival.clock), ...entrySummary(event, registration, id),
    })),
    confirmed: allowanceUsed(registration).get(id) ?? 0,
    limit: ENTRY_LIMIT,
    entries: entries.filter(entry => includesMember(entry, id)).reverse(),
    teams: teams.filter(team => includesMember(team, id)).map(team => ({
      ...team, status: entries.find(entry => entry.id === team.activeEntryId)?.status ?? 'Not entered',
      invitations: invitations.filter(item => item.teamId === team.id && pending(item)),
    })),
    sent: invitations.filter(item => item.sender.id === id).reverse(),
    received: invitations.filter(item => item.recipient.id === id).reverse(),
    notices: mine.map(({ recipientId, ...item }) => item),
    unread: mine.filter(item => !item.read).length,
  }
}

export function organizerRegistration(program, ownerId, code) {
  const event = program.events.find(item => item.code === code)
  ensure(event && event.ownerId === ownerId, 'You can inspect only your own events.', 404)
  const registration = registrationOf(program)
  const used = allowanceUsed(registration)
  return {
    festival: program.festival, event: { code, title: event.title, capacity: event.capacity,
      state: stateOf(event, program.festival?.clock), ...entrySummary(event, registration) },
    waiting: queue(registration, code).map(entry => ({ ...entry, blockers: blockers(entry, used),
      scheduleConflicts: participantConflicts(program, code, entry.members) })),
    entries: registration.entries.filter(entry => entry.code === code && entry.status !== 'Waiting').reverse(),
  }
}

export function markRead(registration, id, userId) {
  const item = registration.notices.find(record => record.id === id && record.recipientId === userId)
  ensure(item, 'Notice not found.', 404)
  if (item.read) return { unchanged: true }
  item.read = true
  return {}
}
