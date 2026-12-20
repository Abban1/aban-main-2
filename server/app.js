import express from 'express'
import helmet from 'helmet'
import { rateLimit } from 'express-rate-limit'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  catalog, changePublication, compareClosing, compareText, configureFestival, advanceClock,
  editEvent, ensure, eventCounts, eventInput, PROFILE, RequestError, requiredText, ROLES,
  stateOf, validateWorkshopLimit,
} from './policy.js'
import { createAccount, normalizeEmail, passwordMatches, sessionHandlers, userView } from './auth.js'
import {
  answerInvitation, changeMembership, closeRegistrations, createTeam, entrySummary, inviteMember,
  markRead, memberOf, organizerRegistration, participantRegistration, registrationOf, submitEntry, withdrawEntry,
} from './registration.js'
import { programRouter } from './program-api.js'
import { sessionFor, sessionView, validateAllocatedEvent } from './schedule.js'

const dist = fileURLToPath(new URL('../dist/', import.meta.url))

function requireRole(...roles) {
  return (req, _res, next) => {
    ensure(req.user, 'Sign in to access this view.', 401)
    ensure(!roles.length || roles.includes(req.user.role), 'Your account does not have access to this action.', 403)
    next()
  }
}

function eventView(event, program, names) {
  const { ownerId, ...record } = event
  const { occupancy, vacancies, queueSize } = entrySummary(event, registrationOf(program))
  return { ...record, organizerName: names.get(ownerId) ?? 'Organizer', state: stateOf(event, program.festival?.clock),
    occupancy, vacancies: event.canceledAt ? 0 : vacancies, queueSize, allocation: sessionView(program, sessionFor(program, event.code)) }
}

export function createApp(store, { trustProxy = false, serveFrontend = true } = {}) {
  const app = express()
  app.disable('x-powered-by')
  if (trustProxy) app.set('trust proxy', 1)
  app.use(helmet({
    strictTransportSecurity: process.env.NODE_ENV === 'production' ? undefined : false,
    contentSecurityPolicy: {
      directives: { upgradeInsecureRequests: process.env.NODE_ENV === 'production' ? [] : null },
    },
  }))
  const api = express.Router()
  const session = sessionHandlers(store)
  const authenticationLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 40,
    standardHeaders: 'draft-8', legacyHeaders: false, message: { error: 'Too many attempts. Try again in a few minutes.' } })

  api.use((req, res, next) => {
    res.set('Cache-Control', 'no-store')
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      ensure(req.get('X-Festival-Request') === '1', 'Request could not be verified.', 403)
    }
    next()
  })
  api.use(express.json({ limit: '128kb' }))
  api.use(session.identify)

  async function names() {
    const organizers = await store.users.find({ role: 'organizer' }, { projection: { name: 1 } }).toArray()
    return new Map(organizers.map(user => [user._id.toString(), user.name]))
  }

  async function readEvents() {
    const [program, organizers] = await Promise.all([store.readProgram(), names()])
    return { program, events: program.events.map(event => eventView(event, program, organizers)) }
  }

  api.get('/health', async (_req, res) => {
    await store.db.command({ ping: 1 })
    res.json({ status: 'ok' })
  })

  api.get('/home', async (_req, res) => {
    const { program, events } = await readEvents()
    const published = events.filter(event => event.published)
    const deadlines = published.filter(event => !event.canceledAt && event.closing > program.festival.clock).sort(compareClosing).slice(0, 3)
    res.json({ festival: program.festival, profileId: PROFILE, total: published.length, deadlines })
  })

  api.get('/events', async (req, res) => {
    const { events } = await readEvents()
    res.json(catalog(events, req.query))
  })

  api.get('/events/:code', async (req, res) => {
    const program = await store.readProgram()
    const event = program.events.find(record => record.code === req.params.code)
    ensure(event, 'Event not found.', 404)
    ensure(event.published || req.user?.role === 'admin' || req.user?._id.toString() === event.ownerId,
      'You do not have access to this draft.', 403)
    res.json({ event: eventView(event, program, await names()) })
  })

  api.get('/session', (req, res) => res.json({ user: userView(req.user) }))
  api.post('/register', authenticationLimit, async (req, res) => {
    const user = await createAccount(store.users, req.body ?? {}, 'participant')
    await session.start(req, res, user)
    res.status(201).json({ user: userView(user) })
  })
  api.post('/sign-in', authenticationLimit, async (req, res) => {
    const input = req.body ?? {}
    const user = await store.users.findOne({ email: normalizeEmail(input.email) })
    ensure(await passwordMatches(input.password, user), 'Email or password is incorrect.', 401)
    await session.start(req, res, user)
    res.json({ user: userView(user) })
  })
  api.post('/sign-out', async (req, res) => {
    await session.end(req, res)
    res.json({ user: null })
  })
  api.patch('/profile', requireRole('participant'), async (req, res) => {
    const input = req.body ?? {}
    ensure(Object.keys(input).every(key => ['name', 'university'].includes(key)),
      'Only name and university can change.')
    const update = {
      name: requiredText(input.name ?? req.user.name, 'Name'),
      university: requiredText(input.university ?? req.user.university, 'University'),
    }
    await store.users.updateOne({ _id: req.user._id }, { $set: update })
    res.json({ user: userView({ ...req.user, ...update }) })
  })

  api.get('/participant', requireRole('participant'), async (req, res) => {
    const { program, events } = await readEvents()
    res.json({ festival: program.festival, user: userView(req.user),
      events: events.filter(event => event.state === 'Open').sort(compareClosing) })
  })

  api.get('/participant/registration', requireRole('participant'), async (req, res) => {
    res.json(participantRegistration(await store.readProgram(), req.user._id.toString()))
  })

  function registrationAction(change) {
    return async (req, res) => {
      const actor = memberOf(req.user)
      const result = await store.changeProgram(program => {
        const registration = registrationOf(program)
        program.registration = registration
        const result = change(program, registration, actor, req)
        return { ...program, registration, result, unchanged: result.unchanged }
      })
      res.json(result)
    }
  }

  const participant = requireRole('participant')
  api.post('/participant/teams', participant, registrationAction((program, registration, actor, req) =>
    createTeam(program, registration, actor, req.body?.code, req.body?.name)))
  api.post('/participant/teams/:id/invitations', participant, async (req, res) => {
    const user = await store.users.findOne({ email: normalizeEmail(req.body?.email), role: 'participant' })
    return registrationAction((program, registration, actor) =>
      inviteMember(program, registration, actor, req.params.id, user && memberOf(user)))(req, res)
  })
  api.patch('/participant/invitations/:id', participant, registrationAction((program, registration, actor, req) =>
    answerInvitation(program, registration, actor, req.params.id, req.body?.decision)))
  api.post('/participant/teams/:id/leadership', participant, registrationAction((program, registration, actor, req) => {
    ensure(typeof req.body?.memberId === 'string' && req.body.memberId, 'Choose another accepted member as captain.')
    return changeMembership(program, registration, actor, req.params.id, req.body.memberId)
  }))
  api.post('/participant/teams/:id/leave', participant, registrationAction((program, registration, actor, req) =>
    changeMembership(program, registration, actor, req.params.id)))
  api.post('/participant/events/:code/entries', participant, registrationAction((program, registration, actor, req) =>
    submitEntry(program, registration, actor, req.user.division, req.params.code, req.body?.teamId)))
  api.post('/entries/:id/withdraw', requireRole('participant', 'organizer'), registrationAction((program, registration, actor, req) =>
    withdrawEntry(program, registration, actor, req.user.role, req.params.id, req.body?.reason)))
  api.patch('/participant/notices/:id', participant, registrationAction((_program, registration, actor, req) =>
    markRead(registration, req.params.id, actor.id)))
  api.get('/organizer/events/:code/entries', requireRole('organizer'), async (req, res) => {
    res.json(organizerRegistration(await store.readProgram(), req.user._id.toString(), req.params.code))
  })

  api.get('/organizer', requireRole('organizer'), async (req, res) => {
    const program = await store.readProgram()
    const id = req.user._id.toString()
    const organizers = new Map([[id, req.user.name]])
    const owned = program.events.filter(event => event.ownerId === id).map(event => eventView(event, program, organizers))
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : ''
    const events = owned.filter(event => event.title.toLowerCase().includes(search) || event.code.toLowerCase().includes(search))
      .sort((a, b) => compareText(a.code, b.code))
    res.json({ festival: program.festival, counts: eventCounts(owned), events })
  })

  api.post('/organizer/events', requireRole('organizer'), async (req, res) => {
    const event = await store.changeProgram(({ festival, events }) => {
      const record = eventInput(req.body ?? {}, festival)
      ensure(!events.some(item => item.code === record.code), 'That event code already exists.', 409)
      const created = { ...record, ownerId: req.user._id.toString(), published: false }
      return { festival, events: [...events, created], result: created }
    })
    res.status(201).json({ code: event.code })
  })

  function updateEvent(change) {
    return async (req, res) => {
      const code = await store.changeProgram(program => {
        const { festival, events } = program
        const current = events.find(event => event.code === req.params.code)
        ensure(current, 'Event not found.', 404)
        ensure(current.ownerId === req.user._id.toString(), 'Only the event owner can change this record.', 403)
        const updated = change(current, req.body ?? {}, festival)
        validateAllocatedEvent(program, current, updated)
        const next = events.map(event => event === current ? updated : event)
        validateWorkshopLimit(next, updated)
        return { festival: updated.published ? { ...festival, datesLocked: true } : festival, events: next, result: updated.code }
      })
      res.json({ code })
    }
  }

  api.patch('/organizer/events/:code', requireRole('organizer'), updateEvent(editEvent))
  api.post('/organizer/events/:code/publish', requireRole('organizer'),
    updateEvent((event, _input, festival) => changePublication(event, true, festival)))
  api.post('/organizer/events/:code/unpublish', requireRole('organizer'),
    updateEvent((event, _input, festival) => changePublication(event, false, festival)))

  api.get('/admin', requireRole('admin'), async (_req, res) => {
    const [{ program, events }, groups] = await Promise.all([
      readEvents(),
      store.users.aggregate([{ $group: { _id: '$role', count: { $sum: 1 } } }]).toArray(),
    ])
    const accounts = Object.fromEntries(ROLES.map(role => [role, 0]))
    for (const group of groups) accounts[group._id] = group.count
    res.json({ festival: program.festival, counts: eventCounts(events), accounts,
      drafts: events.filter(event => event.state === 'Draft').sort((a, b) => compareText(a.code, b.code)) })
  })

  api.patch('/admin/festival', requireRole('admin'), async (req, res) => {
    const festival = await store.changeProgram(current => {
      const updated = configureFestival(req.body ?? {}, current.festival, current.events)
      return { festival: updated, events: current.events, result: updated }
    })
    res.json({ festival })
  })

  api.post('/admin/clock', requireRole('admin'), async (req, res) => {
    const festival = await store.changeProgram(current => {
      const updated = advanceClock(current.festival, req.body?.clock)
      const registration = closeRegistrations(current, updated.clock)
      return { festival: updated, events: current.events, registration, result: updated }
    })
    res.json({ festival })
  })

  api.get('/admin/users', requireRole('admin'), async (req, res) => {
    const { role = '' } = req.query
    ensure(!role || ROLES.includes(role), 'Choose a valid role.')
    const term = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : ''
    const records = await store.users.find(role ? { role } : {}, { projection: { passwordHash: 0 } }).toArray()
    const users = records.filter(user => user.name.toLowerCase().includes(term) || user.email.includes(term))
      .sort((a, b) => compareText(a.name.toLowerCase(), b.name.toLowerCase()) || compareText(a.email, b.email))
    res.json({ users: users.map(userView) })
  })

  api.post('/admin/users', requireRole('admin'), async (req, res) => {
    const input = req.body ?? {}
    ensure(['organizer', 'judge'].includes(input.role), 'Select Organizer or Judge.')
    const user = await createAccount(store.users, input, input.role)
    res.status(201).json({ user: userView(user) })
  })

  api.use(programRouter(store, requireRole))
  api.use((_req, _res, next) => next(new RequestError(404, 'API route not found.')))
  app.use('/api', api)
  if (serveFrontend && existsSync(dist)) {
    app.use(express.static(dist, { index: false }))
    app.get(/.*/, (_req, res) => res.sendFile('index.html', { root: dist }))
  }
  app.use((error, _req, res, _next) => {
    const status = error.status ?? 500
    if (status >= 500 && !(error instanceof RequestError)) console.error('Festival request failed:', error.name)
    const message = error instanceof RequestError ? error.message
      : status === 400 ? 'Invalid request body.' : status === 413 ? 'Request body is too large.' : 'Something went wrong.'
    res.status(status).json({ error: message })
  })
  return app
}
