export const PROFILE = 'P01'
export const FORMATS = ['Workshop', 'Competition']
export const STATES = ['Open', 'Upcoming', 'Closed', 'Canceled']
export const ROLES = ['participant', 'organizer', 'judge', 'admin']
export const SORTS = ['default', 'fee-asc', 'fee-desc', 'closing-asc', 'closing-desc']

export class RequestError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

export function ensure(condition, message, status = 400) {
  if (!condition) throw new RequestError(status, message)
}

export function requiredText(value, label, limit = 160) {
  ensure(typeof value === 'string' && value.trim() && value.trim().length <= limit,
    `${label} is required and must be at most ${limit} characters.`)
  return value.trim()
}

function calendarValue(value, label, minute) {
  const pattern = minute ? /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/ : /^\d{4}-\d{2}-\d{2}$/
  ensure(typeof value === 'string' && pattern.test(value) && value >= '0001', `Enter a valid ${label}.`)
  const date = new Date(minute ? `${value}:00Z` : `${value}T00:00:00Z`)
  ensure(Number.isFinite(+date) && date.toISOString().slice(0, minute ? 16 : 10) === value, `Enter a valid ${label}.`)
  return value
}

export function addDays(date, count) {
  const day = new Date(`${date}T00:00:00Z`)
  day.setUTCDate(day.getUTCDate() + count)
  const result = day.toISOString().slice(0, 10)
  ensure(/^\d{4}-\d{2}-\d{2}$/.test(result), 'The festival must fit within the calendar.')
  return result
}

export function validateWindow(event, festival) {
  ensure(event.opening < event.closing, `Opening must precede closing for ${event.code}.`)
  ensure(event.closing < `${festival.firstDate}T00:00`,
    `Closing for ${event.code} must be before midnight at the start of the first festival date.`)
}

export function configureFestival(input, festival, events) {
  const title = requiredText(input.title, 'Festival title')
  const firstDate = calendarValue(input.firstDate, 'first date', false)
  const lastDate = addDays(firstDate, 2)
  ensure(!festival?.datesLocked || firstDate === festival.firstDate,
    'Festival dates were permanently locked by the first publication.', 409)
  const clock = festival?.clock ?? calendarValue(input.clock, 'initial festival clock', true)
  const updated = { title, firstDate, lastDate, clock, profileId: PROFILE, datesLocked: festival?.datesLocked ?? false }
  for (const event of events) validateWindow(event, updated)
  return updated
}

export function advanceClock(festival, value) {
  ensure(festival, 'Configure the festival before advancing its clock.', 409)
  const clock = calendarValue(value, 'festival clock', true)
  ensure(clock > festival.clock, 'The festival clock may only advance to a later minute.', 409)
  return { ...festival, clock }
}

function integerInRange(value, name, min, max) {
  ensure(Number.isInteger(value) && value >= min && value <= max,
    `${name} must be a whole number from ${min} to ${max}.`)
  return value
}

export function eventInput(input, festival) {
  ensure(festival, 'The festival must be configured before creating or editing events.', 409)
  ensure(typeof input.code === 'string' && input.code.length > 0 && !/[^A-Z0-9]/.test(input.code),
    'Event code must contain only uppercase English letters and digits.')
  ensure(FORMATS.includes(input.format), 'Format must be Workshop or Competition.')
  const event = {
    code: input.code,
    title: requiredText(input.title, 'Title'),
    description: requiredText(input.description, 'Description', 5000),
    format: input.format,
    capacity: integerInRange(input.capacity, 'Capacity', 1, 20),
    fee: integerInRange(input.fee, 'Entry fee', 0, 4000),
    opening: calendarValue(input.opening, 'opening time', true),
    closing: calendarValue(input.closing, 'closing time', true),
  }
  validateWindow(event, festival)
  return event
}

export function stateOf(event, clock) {
  if (event.canceledAt) return 'Canceled'
  if (!event.published) return 'Draft'
  if (clock < event.opening) return 'Upcoming'
  return clock < event.closing ? 'Open' : 'Closed'
}

export function editEvent(current, input, festival) {
  ensure(!current.canceledAt, 'A canceled event cannot be edited.', 409)
  ensure(!Object.hasOwn(input, 'code') || current.code === input.code, 'Event code cannot change.', 409)
  const updated = { ...current, ...eventInput({ ...current, ...input, code: current.code }, festival) }
  if (current.published && festival.clock >= current.opening) {
    const locked = ['format', 'capacity', 'fee', 'opening', 'closing']
    ensure(locked.every(field => updated[field] === current[field]),
      'After a published event opens, only its title and description can change.', 409)
  }
  return updated
}

export function changePublication(event, published, festival) {
  ensure(!event.canceledAt, 'A canceled event cannot be reopened.', 409)
  ensure(event.published !== published, published ? 'This event is already published.' : 'This event is already a draft.', 409)
  ensure(festival.clock < event.opening, 'Publication and unpublication are allowed only before opening.', 409)
  return { ...event, published }
}

export const compareText = (a, b) => a < b ? -1 : a > b ? 1 : 0
export const compareClosing = (a, b) => compareText(a.closing, b.closing) || compareText(a.code, b.code)

export function validateWorkshopLimit(events, updated) {
  if (!updated.published || updated.canceledAt || updated.format !== 'Workshop') return
  const boundaries = events
    .filter(event => event.published && !event.canceledAt && event.format === 'Workshop' && event.ownerId === updated.ownerId)
    .flatMap(event => [[event.opening, 1], [event.closing, -1]])
    .sort(([a, deltaA], [b, deltaB]) => compareText(a, b) || deltaA - deltaB)
  let open = 0
  for (const [, change] of boundaries) {
    open += change
    ensure(open <= 2, 'An organizer may have at most two published workshop registration windows open at once.', 409)
  }
}

export function eventCounts(events) {
  const counts = { Draft: 0, Upcoming: 0, Open: 0, Closed: 0 }
  for (const event of events) counts[event.state] = (counts[event.state] ?? 0) + 1
  return counts
}

export function catalog(events, query) {
  const search = typeof query.search === 'string' ? query.search.trim().toLowerCase() : ''
  const { format = '', state = '', sort = 'default' } = query
  ensure(!format || FORMATS.includes(format), 'Choose a valid format.')
  ensure(!state || STATES.includes(state), 'Choose a valid state.')
  ensure(SORTS.includes(sort), 'Choose a valid sort order.')
  const result = events.filter(event => event.published
    && event.title.toLowerCase().includes(search)
    && (!format || event.format === format) && (!state || event.state === state))
  const direction = sort.endsWith('-desc') ? -1 : 1
  result.sort((a, b) => {
    if (sort === 'default') return STATES.indexOf(a.state) - STATES.indexOf(b.state) || compareClosing(a, b)
    const value = sort.startsWith('fee') ? a.fee - b.fee : compareText(a.closing, b.closing)
    return direction * value || compareText(a.code, b.code)
  })
  const total = result.length
  const pageCount = Math.max(1, Math.ceil(total / 6))
  const page = Math.min(pageCount, Math.max(1, Number.parseInt(query.page, 10) || 1))
  return { events: result.slice((page - 1) * 6, page * 6), total, page, pageCount }
}
