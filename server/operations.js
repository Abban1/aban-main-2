import { randomUUID } from 'node:crypto'
import { ensure, requiredText } from './policy.js'

export function operationsOf(program) {
  return program.operations ??= {
    venues: [], sessions: [], invoices: [], attendance: [], evaluations: [], rankings: [],
    appeals: [], audit: [], requests: [],
  }
}

export function publishedEvent(program, code) {
  const event = program.events.find(item => item.code === code && item.published)
  ensure(event, 'Published event not found.', 404)
  return event
}

export function ownedEvent(program, code, actor) {
  const event = publishedEvent(program, code)
  ensure(event.ownerId === actor.id, 'Only the event owner may take this action.', 403)
  return event
}

export function activeEvent(program, code) {
  const event = publishedEvent(program, code)
  ensure(!event.canceledAt, 'This event is canceled.', 409)
  return event
}

export const byCode = (records, code) => records.find(item => item.code === code)
export const accountActor = user => ({ id: user._id.toString(), name: user.name, role: user.role })
export const systemActor = { id: 'system', name: 'System', role: 'system' }
export const roundFraction = (numerator, denominator) => Math.floor((2 * numerator + denominator) / (2 * denominator))
export const clockMillis = time => Date.parse(`${time}:00Z`)

export function audit(program, actor, code, action, before, after) {
  operationsOf(program).audit.push({
    id: randomUUID(), actor, code, action, at: program.festival?.clock ?? null,
    before: structuredClone(before ?? null), after: structuredClone(after ?? null),
  })
}

export function idempotent(program, actor, action, input, execute) {
  const { operationId: key, ...values } = input
  const id = requiredText(key, 'Operation ID', 128)
  const requests = operationsOf(program).requests
  const prior = requests.find(request => request.id === id)
  const signature = JSON.stringify(values, (_key, value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value
    return Object.fromEntries(Object.keys(value).sort().map(field => [field, value[field]]))
  })
  if (prior) {
    ensure(prior.actorId === actor.id && prior.action === action && prior.signature === signature,
      'This operation ID is already in use for a different request.', 409)
    return { result: prior.result, unchanged: true }
  }
  const result = execute(values)
  requests.push({ id, actorId: actor.id, action, signature, result: structuredClone(result) })
  return { result }
}
