import { pathToFileURL } from 'node:url'
import { connectDatabase } from './database.js'
import { createAccount, normalizeEmail, passwordMatches } from './auth.js'
import { changePublication, configureFestival, advanceClock, eventInput, ensure, validateWorkshopLimit } from './policy.js'

const initialClock = '2027-01-02T09:00'
const demoClock = '2027-01-08T12:00'
const program = [
  ['WS101', 'Build a Tiny Robot', 'Workshop', 1500, '07T09:00', '09T17:00', 0,
    'Assemble a small wheeled robot, wire its sensors and program it to navigate a tabletop course.'],
  ['CP201', 'Inter-University Hackathon', 'Competition', 2500, '06T10:00', '10T18:00', 1,
    'Build and pitch a working prototype in a team. Judges will assess the design, implementation and presentation.'],
  ['WS102', 'Design for the Web', 'Workshop', 750, '07T10:00', '11T16:00', 1,
    'Turn a sketch into an accessible, responsive web layout and test it across screen sizes.'],
  ['CP202', 'Robo Rally', 'Competition', 3000, '09T09:00', '13T16:00', 0,
    'Bring a team-built robot and compete on a timed course with turns, ramps and checkpoints.'],
  ['WS103', 'Machine Learning Studio', 'Workshop', 1200, '10T10:00', '14T16:00', 0,
    'Train a small image classifier, inspect its errors and compare approaches to improving its predictions.'],
  ['CP203', 'Code Sprint', 'Competition', 1000, '04T09:00', '08T12:00', 1,
    'Solve algorithmic challenges with your team in a timed programming contest.'],
  ['WS104', 'Electronics Lab', 'Workshop', 0, '03T09:00', '06T18:00', 0,
    'Use a breadboard and a multimeter to build, measure and troubleshoot basic circuits.'],
]

async function getSeedUser(users, account) {
  const email = normalizeEmail(account.email)
  let existing = await users.findOne({ email })
  if (!existing) {
    try {
      return await createAccount(users, account, account.role)
    } catch (error) {
      if (error.status !== 409) throw error
      existing = await users.findOne({ email })
    }
  }
  ensure(existing?.role === account.role, 'A seed email is already assigned to a different role.')
  return existing
}

export async function seedFromEnvironment(store, env = process.env, { accountsOnly = false } = {}) {
  const accounts = [
    { key: 'ADMIN', name: 'Festival Administrator', role: 'admin' },
    { key: 'ORGANIZER_ONE', name: 'Ayesha Khan', role: 'organizer' },
    { key: 'ORGANIZER_TWO', name: 'Hamza Malik', role: 'organizer' },
  ].map(({ key, ...account }) => ({
    ...account, email: env[`SEED_${key}_EMAIL`], password: env[`SEED_${key}_PASSWORD`],
  }))
  ensure(accounts.every(account => account.email && account.password), 'Set all six SEED account variables before seeding.')
  ensure(new Set(accounts.map(account => normalizeEmail(account.email))).size === 3, 'Seed emails must be distinct.')
  ensure(accounts.every(account => account.password.length >= 12 && Buffer.byteLength(account.password) <= 256),
    'Use dedicated seed passwords of at least 12 characters and at most 256 bytes.')
  const [, ...organizers] = await Promise.all(accounts.map(account => getSeedUser(store.users, account)))
  if (env.SEED_PARTICIPANT_EMAIL || env.SEED_PARTICIPANT_PASSWORD) await seedParticipant(store, env)
  if (accountsOnly) return
  await store.changeProgram(({ festival, events }) => {
    if (festival || events.length) return { festival, events }
    const configured = configureFestival({
      title: 'University Technology Festival', firstDate: '2027-01-16', clock: initialClock,
    }, null, [])
    const published = []
    for (const [code, title, format, fee, opening, closing, owner, description] of program) {
      const draft = { ...eventInput({
        code, title, format, description, fee, capacity: 20,
        opening: `2027-01-${opening}`, closing: `2027-01-${closing}`,
      }, configured), ownerId: organizers[owner]._id.toString(), published: false }
      const event = changePublication(draft, true, configured)
      published.push(event)
      validateWorkshopLimit(published, event)
    }
    return {
      festival: { ...advanceClock(configured, demoClock), datesLocked: true },
      events: published,
    }
  })
}

async function seedParticipant(store, env) {
  const password = env.SEED_PARTICIPANT_PASSWORD
  ensure(env.SEED_PARTICIPANT_EMAIL && password?.length >= 12 && Buffer.byteLength(password) <= 256,
    'Set the participant seed email and a dedicated password of at least 12 characters.')
  const account = await getSeedUser(store.users, { role: 'participant', name: 'Festival Test Participant',
    email: env.SEED_PARTICIPANT_EMAIL, password, university: 'Demo University', division: 'A' })
  ensure(await passwordMatches(password, account), 'The participant already exists with a different password.')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let store
  try {
    store = await connectDatabase()
    if (process.argv.includes('--participant-only')) {
      await seedParticipant(store, process.env)
    } else {
      await seedFromEnvironment(store, process.env, { accountsOnly: process.argv.includes('--accounts-only') })
    }
    console.log('Festival seed is ready.')
  } catch (error) {
    console.error(error.status ? error.message : `Festival seed failed (${error.name}). Check the MongoDB connection and configuration.`)
    process.exitCode = 1
  } finally {
    await store?.client.close()
  }
}
