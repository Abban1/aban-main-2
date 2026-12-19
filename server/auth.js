import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { ensure, requiredText } from './policy.js'

const scrypt = promisify(scryptCallback)
const cookieName = 'festival_session'
const duration = 7 * 24 * 60 * 60 * 1000
const cookieOptions = { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/' }
const dummyHash = '00000000000000000000000000000000:' + '0'.repeat(128)

export function normalizeEmail(value) {
  const email = requiredText(value, 'Email', 254).toLowerCase()
  ensure(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email), 'Enter a valid email address.')
  return email
}

function validPassword(value) {
  return typeof value === 'string' && value.length > 0 && Buffer.byteLength(value) <= 256
}

export async function passwordHash(password) {
  ensure(validPassword(password), 'Password is required and must be at most 256 bytes.')
  const salt = randomBytes(16).toString('hex')
  const digest = await scrypt(password, salt, 64)
  return `${salt}:${digest.toString('hex')}`
}

export async function passwordMatches(password, user) {
  if (!validPassword(password)) return false
  const [salt, hex] = (user?.passwordHash ?? dummyHash).split(':')
  const digest = await scrypt(password, salt, 64)
  return timingSafeEqual(digest, Buffer.from(hex, 'hex')) && Boolean(user)
}

export function userView(user) {
  if (!user) return null
  const { _id, name, email, role, university, division } = user
  return { id: _id.toString(), name, email, role, university, division }
}

export async function createAccount(users, input, role) {
  const user = {
    name: requiredText(input.name, 'Name'),
    email: normalizeEmail(input.email),
    role,
  }
  if (role === 'participant') {
    user.university = requiredText(input.university, 'University')
    ensure(['A', 'B', 'C'].includes(input.division), 'Academic division must be A, B or C.')
    user.division = input.division
  }
  user.passwordHash = await passwordHash(input.password)
  try {
    const { insertedId } = await users.insertOne(user)
    return { ...user, _id: insertedId }
  } catch (error) {
    if (error.code === 11000) ensure(false, 'An account with that email already exists.', 409)
    throw error
  }
}

const hashToken = token => createHash('sha256').update(token).digest('hex')

function tokenOf(req) {
  const cookie = req.headers.cookie?.split(';').map(part => part.trim())
    .find(part => part.startsWith(`${cookieName}=`))
  const token = cookie?.slice(cookieName.length + 1)
  return /^[a-f0-9]{64}$/.test(token ?? '') ? hashToken(token) : null
}

export function sessionHandlers({ sessions, users }) {
  return {
    async identify(req, _res, next) {
      const id = tokenOf(req)
      if (id) {
        const session = await sessions.findOne({ _id: id, expiresAt: { $gt: new Date() } })
        if (session) req.user = await users.findOne({ _id: session.userId })
      }
      next()
    },
    async start(req, res, user) {
      const token = randomBytes(32).toString('hex')
      const current = tokenOf(req)
      if (current) await sessions.deleteOne({ _id: current })
      await sessions.insertOne({ _id: hashToken(token), userId: user._id, expiresAt: new Date(Date.now() + duration) })
      res.cookie(cookieName, token, { ...cookieOptions, maxAge: duration })
    },
    async end(req, res) {
      const id = tokenOf(req)
      if (id) await sessions.deleteOne({ _id: id })
      res.clearCookie(cookieName, cookieOptions)
    },
  }
}
