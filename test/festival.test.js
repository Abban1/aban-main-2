import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { after, before, test } from 'node:test'
import { once } from 'node:events'
import { MongoMemoryServer } from 'mongodb-memory-server'
import { createApp } from '../server/app.js'
import { connectDatabase } from '../server/database.js'
import { seedFromEnvironment } from '../server/seed.js'
import { catalog, configureFestival, stateOf } from '../server/policy.js'
import { organizerRegistration, registrationOf, submitEntry, withdrawEntry } from '../server/registration.js'

let mongo
let store
let server
let origin
const password = randomBytes(20).toString('hex')
const adminEmail = 'admin@festival.test'
const firstEmail = 'first@festival.test'
const secondEmail = 'second@festival.test'

before(async () => {
  mongo = await MongoMemoryServer.create()
  store = await connectDatabase(mongo.getUri(), 'festival_test')
  await seedFromEnvironment(store, {
    SEED_ADMIN_EMAIL: adminEmail, SEED_ADMIN_PASSWORD: password,
    SEED_ORGANIZER_ONE_EMAIL: firstEmail, SEED_ORGANIZER_ONE_PASSWORD: password,
    SEED_ORGANIZER_TWO_EMAIL: secondEmail, SEED_ORGANIZER_TWO_PASSWORD: password,
  })
  server = createApp(store).listen(0, '127.0.0.1')
  await once(server, 'listening')
  origin = `http://127.0.0.1:${server.address().port}`
})

after(async () => {
  if (server) await new Promise(resolve => server.close(resolve))
  await store?.client.close()
  await mongo?.stop()
})

function browser() {
  let cookie
  return async (path, method = 'GET', body) => {
    const response = await fetch(`${origin}/api${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Festival-Request': '1', ...(cookie ? { cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    if (response.headers.has('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0]
    return { status: response.status, data: await response.json() }
  }
}

async function signedIn(email) {
  const request = browser()
  assert.equal((await request('/sign-in', 'POST', { email, password })).status, 200)
  return request
}

test('catalog, landing deadlines, combined filters, state boundaries and clock totals agree', async () => {
  const visitor = browser()
  const home = (await visitor('/home')).data
  assert.equal(home.total, 7)
  assert.equal(home.festival.profileId, 'P01')
  assert.equal(home.festival.lastDate, '2027-01-18')
  assert.deepEqual(home.deadlines.map(event => event.code), ['WS101', 'CP201', 'WS102'])
  const events = (await visitor('/events')).data
  assert.equal(events.total, 7)
  assert.deepEqual(events.events.map(event => event.code), ['WS101', 'CP201', 'WS102', 'CP202', 'WS103', 'WS104'])
  assert.equal((await visitor('/events?page=2')).data.events[0].code, 'CP203')
  assert.equal((await visitor('/events/CP203')).data.event.state, 'Closed')
  assert.equal((await visitor('/events?search=%20DESIGN%20&format=Workshop&state=Open&sort=fee-desc')).data.total, 1)
  assert.equal((await visitor('/events?search=DESIGN&format=Competition&state=Open')).data.total, 0)
  assert.equal((await visitor('/events?sort=fee-desc')).data.events[0].code, 'CP202')
  const admin = await signedIn(adminEmail)
  assert.deepEqual((await admin('/admin')).data.counts, { Draft: 0, Upcoming: 2, Open: 3, Closed: 2 })
})

test('participant-only registration, normalized email uniqueness, profile restrictions and judge identity', async () => {
  const participant = browser()
  const admin = await signedIn(adminEmail)
  const { status, data } = await participant('/register', 'POST', {
    name: 'Student', email: ' STUDENT@festival.test ', password, university: 'Example University', division: 'B', role: 'admin',
  })
  assert.equal(status, 201)
  assert.equal(data.user.role, 'participant')
  assert.equal(data.user.email, 'student@festival.test')
  assert.equal((await participant('/participant')).data.events.length, 3)
  assert.equal((await participant('/profile', 'PATCH', { division: 'A' })).status, 400)
  assert.equal((await participant('/profile', 'PATCH', { name: 'Updated Student', university: 'New University' })).data.user.division, 'B')
  assert.equal((await admin('/admin/users', 'POST', { name: 'Duplicate', email: 'STUDENT@festival.test', password, role: 'judge' })).status, 409)
  assert.equal((await admin('/admin/users', 'POST', { name: 'Judge Example', email: 'judge@festival.test', password, role: 'judge' })).status, 201)
  assert.equal((await admin('/admin/users?search=%20EXAMPLE%20&role=judge')).data.users.length, 1)
  const judge = await signedIn('judge@festival.test')
  assert.equal((await judge('/session')).data.user.role, 'judge')
  assert.equal((await judge('/organizer')).status, 403)
  assert.equal((await judge('/admin')).status, 403)
  await participant('/sign-out', 'POST', {})
  assert.equal((await participant('/participant')).status, 401)
})

test('ownership, rejection atomicity, future workshop conflicts, release and touching windows', async () => {
  const organizer = await signedIn(firstEmail)
  const other = await signedIn(secondEmail)
  const admin = await signedIn(adminEmail)
  const visitor = browser()
  const draft = { title: 'Overlap', description: 'Register for the workshop.', format: 'Workshop', capacity: 20,
    fee: 4000, opening: '2027-01-11T09:00', closing: '2027-01-12T10:00' }
  for (const code of ['NEW1', 'NEW2', 'NEW3']) {
    assert.equal((await organizer('/organizer/events', 'POST', { ...draft, code })).status, 201)
  }
  assert.equal((await organizer('/organizer/events', 'POST', { ...draft, code: 'NEW1' })).status, 409)
  assert.equal((await organizer('/organizer/events', 'POST', { ...draft, code: 'invalid' })).status, 400)
  assert.equal((await organizer('/organizer/events', 'POST', { ...draft, code: 'TRAILING\n' })).status, 400)
  assert.equal((await organizer('/organizer/events', 'POST', { ...draft, code: 'CAP', capacity: 21 })).status, 400)
  assert.equal((await organizer('/organizer/events', 'POST', { ...draft, code: 'FEE', fee: 4001 })).status, 400)
  assert.equal((await organizer('/organizer/events', 'POST', { ...draft, code: 'CAL', closing: '2027-01-16T00:00' })).status, 400)
  assert.equal((await visitor('/events/NEW1')).status, 403)
  assert.equal((await other('/events/NEW1')).status, 403)
  assert.equal((await organizer('/events/NEW1')).data.event.state, 'Draft')
  assert.equal((await admin('/events/NEW1')).data.event.state, 'Draft')
  assert.equal((await other('/organizer/events/NEW1/publish', 'POST', {})).status, 403)
  assert.equal((await organizer('/organizer/events/NEW1', 'PATCH', { code: 'OTHER' })).status, 409)
  const competing = await Promise.all(['NEW1', 'NEW2'].map(code => organizer(`/organizer/events/${code}/publish`, 'POST', {})))
  assert.deepEqual(competing.map(result => result.status).sort(), [200, 409])
  const [winner, loser] = competing[0].status === 200 ? ['NEW1', 'NEW2'] : ['NEW2', 'NEW1']
  assert.equal((await organizer(`/events/${loser}`)).data.event.state, 'Draft')
  assert.equal((await visitor('/home')).data.total, 8)
  assert.equal((await organizer('/organizer?search=%20nEw%20')).data.events.length, 3)
  assert.equal((await organizer('/organizer/events/NEW3', 'PATCH', { opening: draft.closing, closing: '2027-01-13T10:00' })).status, 200)
  assert.equal((await organizer('/organizer/events/NEW3/publish', 'POST', {})).status, 200)
  assert.equal((await organizer('/organizer/events/NEW3', 'PATCH', { opening: draft.opening })).status, 409)
  assert.equal((await visitor('/events/NEW3')).data.event.opening, draft.closing)
  assert.equal((await visitor('/home')).data.total, 9)
  assert.equal((await organizer(`/organizer/events/${winner}/unpublish`, 'POST', {})).status, 200)
  assert.equal((await organizer(`/organizer/events/${loser}/publish`, 'POST', {})).status, 200)
  assert.equal((await organizer('/organizer/events/WS101/unpublish', 'POST', {})).status, 409)
  assert.equal((await organizer('/organizer/events/WS101', 'PATCH', { fee: 100 })).status, 409)
  assert.equal((await organizer('/organizer/events/WS101', 'PATCH', { title: 'Build a Robot' })).status, 200)
  assert.equal((await admin('/admin/festival', 'PATCH', { title: 'Festival', firstDate: '2027-01-17' })).status, 409)
  assert.equal((await admin('/admin/clock', 'POST', { clock: '2027-01-08T12:00' })).status, 409)
  assert.equal((await admin('/admin/clock', 'POST', { clock: '2027-01-10T18:00' })).status, 200)
  assert.equal((await visitor('/events/CP201')).data.event.state, 'Closed')
  assert.equal((await visitor('/events/CP202')).data.event.state, 'Open')
  assert.deepEqual((await admin('/admin')).data.counts, { Draft: 1, Upcoming: 2, Open: 3, Closed: 4 })
})

test('code ties are textual in both directions and editing dates validates drafts', () => {
  const published = ['T2', 'T10'].map(code => ({ code, title: 'Tie', published: true, fee: 50, closing: '2027-01-08T12:00', state: 'Open' }))
  for (const sort of ['default', 'closing-asc', 'closing-desc', 'fee-asc', 'fee-desc']) {
    assert.deepEqual(catalog(published, { sort }).events.map(event => event.code), ['T10', 'T2'])
  }
  const draft = { code: 'TEST', opening: '2027-01-06T12:00', closing: '2027-01-08T12:00' }
  assert.throws(() => configureFestival({ title: 'Festival', firstDate: '2027-01-08', clock: '2027-01-01T12:00' }, null, [draft]),
    /Closing for TEST/)
  assert.equal(stateOf({ ...draft, published: true }, draft.opening), 'Open')
  assert.equal(stateOf({ ...draft, published: true }, draft.closing), 'Closed')
})

test('registration API handles simultaneous entries, invitation history, roster locks and expiry', async () => {
  const admin = await signedIn(adminEmail)
  const organizer = await signedIn(secondEmail)
  const otherOrganizer = await signedIn(firstEmail)
  const people = await Promise.all([['Pilot', 'A'], ['Builder', 'B'], ['Analyst', 'C'], ['Designer', 'A']].map(async ([name, division]) => {
    const request = browser()
    const email = `${name.toLowerCase()}@festival.test`
    const result = await request('/register', 'POST', { name, email, password, university: 'Test University', division })
    assert.equal(result.status, 201)
    return { request, email, id: result.data.user.id }
  }))
  const [pilot, builder, analyst, designer] = people
  for (const [code, format, closing] of [
    ['ZZCLASS', 'Workshop', '2027-01-11T12:00'],
    ['ZZTEAM', 'Competition', '2027-01-11T13:00'],
    ['ZZNEXT', 'Competition', '2027-01-11T14:00'],
  ]) {
    assert.equal((await organizer('/organizer/events', 'POST', {
      code, format, closing, title: code, description: 'Task 2 fixture',
      opening: '2027-01-11T07:00', capacity: 1, fee: 0,
    })).status, 201)
    assert.equal((await organizer(`/organizer/events/${code}/publish`, 'POST', {})).status, 200)
  }
  assert.equal((await admin('/admin/clock', 'POST', { clock: '2027-01-11T08:00' })).status, 200)
  const submit = (person, code, body = {}) => person.request(`/participant/events/${code}/entries`, 'POST', body)
  const simultaneous = await Promise.all([submit(builder, 'ZZCLASS'), submit(builder, 'ZZCLASS')])
  assert.deepEqual(simultaneous.map(item => item.status).sort(), [200, 409])
  const occupied = simultaneous.find(item => item.status === 200).data
  assert.equal((await submit(analyst, 'ZZCLASS')).data.status, 'Waiting')
  const firstA = (await submit(pilot, 'ZZCLASS')).data
  const secondA = (await submit(designer, 'ZZCLASS')).data
  const inspectionPath = '/organizer/events/ZZCLASS/entries'
  assert.equal((await otherOrganizer(inspectionPath)).status, 404)
  assert.deepEqual((await organizer(inspectionPath)).data.waiting.map(entry => entry.id).slice(0, 2), [firstA.id, secondA.id])
  assert.equal((await organizer(`/entries/${occupied.id}/withdraw`, 'POST', {})).status, 400)
  assert.equal((await organizer(`/entries/${occupied.id}/withdraw`, 'POST', { reason: 'Duplicate attendance' })).status, 200)
  assert.equal((await organizer(`/entries/${occupied.id}/withdraw`, 'POST', {})).data.unchanged, true)
  assert.equal((await organizer(inspectionPath)).data.entries[0].id, firstA.id)

  const make = async (person, code, name) => (await person.request('/participant/teams', 'POST', { code, name })).data
  const invite = (person, team, recipient) => person.request(`/participant/teams/${team.id}/invitations`, 'POST', { email: recipient.email })
  const answer = (person, inviteId, decision) => person.request(`/participant/invitations/${inviteId}`, 'PATCH', { decision })
  const team = await make(pilot, 'ZZTEAM', 'Flight Crew')
  const other = await make(analyst, 'ZZTEAM', 'Second Crew')
  const otherInvite = (await invite(analyst, other, builder)).data
  const invitation = (await invite(pilot, team, builder)).data
  assert.equal((await invite(pilot, team, builder)).status, 409)
  assert.equal((await answer(designer, invitation.id, 'Accepted')).status, 403)
  assert.equal((await answer(builder, invitation.id, 'Accepted')).status, 200)
  let builderInfo = (await builder.request('/participant/registration')).data
  assert.equal(builderInfo.received.find(item => item.id === otherInvite.id).status, 'Expired')
  const unaccepted = (await invite(pilot, team, designer)).data
  assert.equal((await submit(builder, 'ZZTEAM', { teamId: team.id })).status, 403)
  const teamEntry = (await submit(pilot, 'ZZTEAM', { teamId: team.id })).data
  assert.equal(teamEntry.status, 'Confirmed')
  assert.equal((await answer(designer, unaccepted.id, 'Accepted')).status, 409)
  assert.equal((await builder.request(`/participant/teams/${team.id}/leave`, 'POST')).status, 409)
  const expiryTeam = await make(pilot, 'ZZNEXT', 'Another Flight')
  const expires = (await invite(pilot, expiryTeam, designer)).data
  assert.equal((await admin('/admin/clock', 'POST', { clock: '2027-01-11T15:00' })).status, 200)
  const designerInfo = (await designer.request('/participant/registration')).data
  assert.equal(designerInfo.received.find(item => item.id === expires.id).resolvedAt, '2027-01-11T14:00')
  assert.equal(designerInfo.entries.find(item => item.id === secondA.id).expiredAt, '2027-01-11T12:00')
  builderInfo = (await builder.request('/participant/registration')).data
  assert.equal(builderInfo.confirmed, 1)
  const notice = builderInfo.notices.find(item => item.entryId === teamEntry.id)
  assert.equal((await designer.request(`/participant/notices/${notice.id}`, 'PATCH')).status, 404)
  await builder.request(`/participant/notices/${notice.id}`, 'PATCH')
  assert.equal((await builder.request('/participant/registration')).data.unread, builderInfo.unread - 1)
})

test('blocked claims keep priority and a released allowance goes to the earliest textual event code', () => {
  const program = { festival: { clock: '2027-01-09T10:00' }, events: ['F1', 'F2', 'F3', 'A2', 'A10'].map(code => ({
    code, ownerId: 'owner', format: 'Workshop', capacity: 1, published: true,
    opening: '2027-01-09T08:00', closing: '2027-01-10T08:00',
  })) }
  const registration = registrationOf(program)
  program.registration = registration
  const entrant = { id: 'entrant', name: 'Entrant at limit' }
  const occupied = ['F1', 'F2', 'F3'].map(code => submitEntry(program, registration, entrant, 'A', code))
  const filled = ['A2', 'A10'].map(code => submitEntry(program, registration, { id: code, name: code }, 'B', code))
  const waiting = ['A2', 'A10'].map(code => submitEntry(program, registration, entrant, 'A', code))
  assert.deepEqual(organizerRegistration(program, 'owner', 'A2').waiting[0].blockers, [entrant])
  for (const entry of filled) withdrawEntry(program, registration, { id: 'owner' }, 'organizer', entry.id, 'Released place')
  assert.deepEqual(waiting.map(item => item.status), ['Waiting', 'Waiting'])
  const firstId = waiting[1].id
  const submittedAt = waiting[1].submittedAt
  program.festival.clock = '2027-01-09T10:01'
  withdrawEntry(program, registration, entrant, 'participant', occupied[0].id)
  assert.deepEqual(waiting.map(item => item.status), ['Waiting', 'Confirmed'])
  assert.equal(waiting[1].id, firstId)
  assert.equal(waiting[1].submittedAt, submittedAt)
  assert.equal(waiting[1].confirmedAt, program.festival.clock)
})
