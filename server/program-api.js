import { Router } from 'express'
import {
  attendanceView, challenge, evaluate, judgeView, openAttendance, participantResults,
  publicResults, publishResults, recordAttendance, ruleAppeal,
} from './assessment.js'
import { decidePayment, financeReport, payRefund, statement, submitPayment } from './finance.js'
import { accountActor, activeEvent, audit, byCode, idempotent, operationsOf, ownedEvent } from './operations.js'
import { compareText, ensure, requiredText, stateOf } from './policy.js'
import { cancelRegistrations, entryNotices, entrySummary, registrationOf, settleWaiting } from './registration.js'
import { allocate, availableProgram, sessionFor, sessionView, venueInput } from './schedule.js'

async function accounts(store, role) {
  const records = await store.users.find({ role }, { projection: { name: 1 } }).toArray()
  return records.map(item => ({ id: item._id.toString(), name: item.name })).sort((a, b) => compareText(a.name, b.name))
}

function allocationView(program, code, actor, judges) {
  const event = ownedEvent(program, code, actor)
  const ops = operationsOf(program)
  const session = sessionFor(program, code)
  return {
    event: { code, title: event.title, format: event.format, capacity: event.capacity, canceledAt: event.canceledAt },
    festival: program.festival, venues: ops.venues, judges, attendance: byCode(ops.attendance, code)?.status,
    assigned: session?.judges ?? [], allocation: sessionView(program, session),
  }
}

function cancelEvent(program, actor, code, input) {
  const event = activeEvent(program, code)
  const ops = operationsOf(program)
  ensure(!byCode(ops.attendance, code), 'An event cannot be canceled after attendance opens.', 409)
  const reason = input.reason ? requiredText(input.reason, 'Cancellation reason', 1000) : 'Canceled by the festival administrator.'
  const allocation = sessionFor(program, code)
  const before = { event: { ...event }, allocation }
  event.canceledAt = program.festival.clock
  event.cancellationReason = reason
  if (allocation) ops.sessions.splice(ops.sessions.indexOf(allocation), 1)
  cancelRegistrations(program, actor, event, reason)
  audit(program, actor, code, 'Event canceled', before, { event, allocation: null })
  return { code, canceledAt: event.canceledAt, reason }
}

function participantSchedule(program, actor) {
  const registration = registrationOf(program)
  const records = registration.entries.filter(entry => entry.members.some(member => member.id === actor.id)).map(entry => {
    const event = program.events.find(item => item.code === entry.code)
    return { ...entry, title: event.title, allocation: sessionView(program, sessionFor(program, entry.code)) }
  })
  const confirmed = records.filter(entry => entry.status === 'Confirmed')
  const scheduled = confirmed.filter(entry => entry.allocation).sort((a, b) =>
    compareText(a.allocation.day, b.allocation.day) || compareText(a.allocation.start, b.allocation.start) || compareText(a.code, b.code))
  return { festival: program.festival, scheduled, waiting: records.filter(entry => entry.status === 'Waiting'),
    unscheduled: confirmed.filter(entry => !entry.allocation), past: records.filter(entry => ['Withdrawn', 'Expired'].includes(entry.status)),
    results: participantResults(program, actor) }
}

export function programRouter(store, requireRole) {
  const router = Router()
  const admin = requireRole('admin')
  const organizer = requireRole('organizer')
  const participant = requireRole('participant')
  const judge = requireRole('judge')

  function change(action, execute) {
    return async (req, res) => {
      const actor = accountActor(req.user)
      const result = await store.changeProgram(program => {
        const route = `${action}/${Object.values(req.params).join('/')}`
        const outcome = idempotent(program, actor, route, req.body ?? {}, values => execute(program, actor, values, req))
        return { ...program, ...outcome }
      })
      res.json(result)
    }
  }

  router.get('/program', async (req, res) => {
    const program = await store.readProgram()
    const registration = registrationOf(program)
    res.json(availableProgram(program, req.query, program.events.map(event =>
      ({ ...event, vacancies: event.canceledAt ? 0 : entrySummary(event, registration).vacancies }))))
  })
  router.get('/results', async (_req, res) => res.json(publicResults(await store.readProgram())))
  router.get('/results/:code', async (req, res) => res.json(publicResults(await store.readProgram(), req.params.code, req.query.version)))
  router.get('/participant/schedule', participant, async (req, res) => {
    res.json(participantSchedule(await store.readProgram(), accountActor(req.user)))
  })
  router.get('/statements/:id', requireRole('participant', 'admin'), async (req, res) => {
    res.json(statement(await store.readProgram(), req.params.id, accountActor(req.user)))
  })
  router.post('/statements/:id/payments', participant, change('Submit payment', (program, actor, input, req) =>
    submitPayment(program, actor, req.params.id, input)))
  router.post('/results/:code/appeals', participant, change('File appeal', (program, actor, input, req) =>
    challenge(program, actor, req.params.code, input)))

  router.get('/organizer/events/:code/allocation', organizer, async (req, res) => {
    const [program, judges] = await Promise.all([store.readProgram(), accounts(store, 'judge')])
    res.json(allocationView(program, req.params.code, accountActor(req.user), judges))
  })
  router.put('/organizer/events/:code/allocation', organizer, async (req, res) => {
    const judges = await accounts(store, 'judge')
    return change('Allocate session', (program, actor, input, request) => {
      const code = request.params.code
      const { moved, first } = allocate(program, actor, code, input, judges)
      const registration = registrationOf(program)
      program.registration = registration
      if (moved) for (const entry of registration.entries.filter(item => item.code === code && item.status === 'Confirmed')) {
        entryNotices(registration, entry, first ? 'Session allocated' : 'Session moved', program.festival.clock)
      }
      settleWaiting(program, registration)
      return allocationView(program, code, actor, judges)
    })(req, res)
  })
  router.get('/organizer/events/:code/attendance', organizer, async (req, res) => {
    res.json(attendanceView(await store.readProgram(), req.params.code, accountActor(req.user)))
  })
  router.post('/organizer/events/:code/attendance', organizer, change('Open attendance', (program, actor, _input, req) =>
    openAttendance(program, actor, req.params.code)))
  router.put('/organizer/events/:code/attendance', organizer, change('Record attendance', (program, actor, input, req) =>
    recordAttendance(program, actor, req.params.code, input)))
  router.post('/organizer/events/:code/results', organizer, change('Publish results', (program, actor, _input, req) =>
    publishResults(program, actor, req.params.code)))
  router.get('/judge/competitions', judge, async (req, res) => res.json(judgeView(await store.readProgram(), accountActor(req.user))))
  router.put('/judge/competitions/:code/teams/:id', judge, change('Evaluate team', (program, actor, input, req) =>
    evaluate(program, actor, req.params.code, req.params.id, input)))

  router.get('/admin/venues', admin, async (_req, res) => {
    const program = await store.readProgram()
    res.json({ venues: operationsOf(program).venues, festival: program.festival })
  })
  router.post('/admin/venues', admin, change('Create venue', (program, actor, input) =>
    venueInput(program, actor, input.code, { ...input, edit: false })))
  router.put('/admin/venues/:code', admin, change('Edit venue', (program, actor, input, req) =>
    venueInput(program, actor, req.params.code, { ...input, edit: true })))
  router.get('/admin/finance', admin, async (req, res) => {
    const [program, organizers] = await Promise.all([store.readProgram(), accounts(store, 'organizer')])
    res.json({ ...financeReport(program, accountActor(req.user), req.query), organizers, festival: program.festival })
  })
  router.post('/admin/statements/:id/decisions', admin, change('Decide payment', (program, actor, input, req) =>
    decidePayment(program, actor, req.params.id, input)))
  router.post('/admin/statements/:id/refunds', admin, change('Pay refund', (program, actor, input, req) =>
    payRefund(program, actor, req.params.id, input)))
  router.post('/admin/events/:code/cancel', admin, change('Cancel event', (program, actor, input, req) =>
    cancelEvent(program, actor, req.params.code, input)))
  router.get('/admin/operations', admin, async (req, res) => {
    const program = await store.readProgram()
    const ops = operationsOf(program)
    res.json({ festival: program.festival,
      events: program.events.filter(item => item.published).map(event => ({
        code: event.code, title: event.title, state: stateOf(event, program.festival.clock),
        canCancel: !event.canceledAt && !byCode(ops.attendance, event.code),
      })),
      appeals: [...ops.appeals].reverse().map(appeal => ({ ...appeal,
        current: byCode(ops.rankings, appeal.code).versions.at(-1) })),
      actions: [...new Set(ops.audit.map(item => item.action))].sort(compareText),
      audit: [...ops.audit].reverse().filter(item => (!req.query.code || item.code === req.query.code)
        && (!req.query.action || item.action === req.query.action)),
    })
  })
  router.post('/admin/appeals/:id/rulings', admin, change('Rule on appeal', (program, actor, input, req) =>
    ruleAppeal(program, actor, req.params.id, input)))
  return router
}
