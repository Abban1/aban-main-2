import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { CalendarDays, Clock3, Code2, FlaskConical, Layers3, Trophy } from 'lucide-react'

export const formats = ['Workshop', 'Competition']
export const states = ['Open', 'Upcoming', 'Closed', 'Canceled']
export const roleNames = { participant: 'Participant', organizer: 'Organizer', judge: 'Judge', admin: 'Administrator' }
export const destinations = {
  participant: '/participant-dashboard', organizer: '/organizer-dashboard', admin: '/admin-dashboard', judge: '/judging',
}
export const initial = { data: null, error: '', loading: true }

export async function api(path, method = 'GET', body, signal) {
  const response = await fetch(`/api${path}`, {
    method, signal, credentials: 'same-origin',
    headers: method === 'GET' ? {} : { 'Content-Type': 'application/json', 'X-Festival-Request': '1' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const value = await response.json().catch(() => null)
  if (!response.ok) throw new Error(value?.error ?? 'Unable to reach the festival server.')
  return value
}

export function useResource(path) {
  const [result, setResult] = useState(initial)
  const [version, setVersion] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    setResult(previous => ({ ...previous, loading: true, error: '' }))
    api(path, 'GET', undefined, controller.signal)
      .then(data => setResult({ data, error: '', loading: false }))
      .catch(error => {
        if (!controller.signal.aborted) setResult({ data: null, error: error.message, loading: false })
      })
    return () => controller.abort()
  }, [path, version])
  return { ...result, reload: () => setVersion(value => value + 1) }
}

export function useMutation(onSuccess) {
  const [status, setStatus] = useState({ busy: false, error: '', message: '' })
  async function run(path, method, values, message, after) {
    setStatus({ busy: true, error: '', message: '' })
    try {
      const result = await api(path, method, values)
      after?.(result)
      onSuccess?.(result)
      setStatus({ busy: false, error: '', message })
    } catch (error) {
      setStatus({ busy: false, error: error.message, message: '' })
    }
  }
  return { ...status, run }
}

export function useOperation(onSuccess) {
  const requestIds = useRef(new Map())
  const mutation = useMutation(result => { if (result) onSuccess?.(result) })
  return { ...mutation, send(path, method, values = {}, message = 'Saved.', after) {
    const key = JSON.stringify([path, method, values])
    if (!requestIds.current.has(key)) requestIds.current.set(key, crypto.randomUUID())
    return mutation.run(path, method, { ...values, operationId: requestIds.current.get(key) }, message, result => {
      if (result) {
        requestIds.current.delete(key)
        after?.(result)
      }
    })
  } }
}

const dateFormatter = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
const shortDate = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const longMonth = new Intl.DateTimeFormat('en-GB', { month: 'long', timeZone: 'UTC' })

export function dateLabel(value) {
  return value ? dateFormatter.format(new Date(`${value.slice(0, 10)}T00:00:00Z`)) : 'Unconfigured'
}

export function rangeLabel(festival) {
  if (!festival) return 'Dates to be announced'
  const { firstDate, lastDate } = festival
  if (firstDate.slice(0, 7) === lastDate.slice(0, 7)) {
    const month = longMonth.format(new Date(`${lastDate}T00:00:00Z`))
    return `${Number(firstDate.slice(-2))}–${Number(lastDate.slice(-2))} ${month} ${lastDate.slice(0, 4)}`
  }
  return `${dateLabel(firstDate)} – ${dateLabel(lastDate)}`
}

export function timeLabel(value, compact = false) {
  const formatter = compact ? shortDate : dateFormatter
  return value ? `${formatter.format(new Date(`${value}:00Z`))}, ${value.slice(11)} PKT` : 'Unconfigured'
}

export const feeLabel = fee => fee === 0 ? 'Free' : `PKR ${fee.toLocaleString('en-PK')}`
export const eventLink = code => `/events/${encodeURIComponent(code)}`

export function Brand() {
  return <Link className="brand" to="/"><span className="brand-icon"><Code2 size={22} strokeWidth={2.4} /></span>
    <span>TechFest<span className="brand-caption">UNIVERSITY TECHNOLOGY FESTIVAL</span></span></Link>
}

export function Clock({ festival }) {
  return <span className="clock"><Clock3 size={17} /> Festival clock <strong>{timeLabel(festival?.clock)}</strong></span>
}

export function State({ value }) {
  return <span className={`state state-${value.toLowerCase()}`}><span />{value}</span>
}

export function FormatIcon({ format }) {
  const Icon = format === 'Workshop' ? FlaskConical : Trophy
  return <span className={`format-icon ${format.toLowerCase()}`}><Icon size={21} /></span>
}

export function Notice({ error, message }) {
  if (!error && !message) return null
  return <p className={`notice ${error ? 'error' : 'success'}`} role={error ? 'alert' : 'status'}>{error || message}</p>
}

export function Empty({ children }) {
  return <div className="empty"><Layers3 size={24} /><p>{children}</p></div>
}

export function Pending({ resource }) {
  if (resource.error) return <Notice error={resource.error} />
  return <p className="loading" role="status">Loading…</p>
}

export function PageHeading({ title, children, festival, showClock = false }) {
  return <div className="page-heading">
    <div><h1>{title}</h1>{children && <p>{children}</p>}</div>
    {showClock && <Clock festival={festival} />}
  </div>
}

export function Field({ label, children, ...props }) {
  return <label className="field"><span>{label}</span>{children ?? <input {...props} />}</label>
}

export function Choices({ label, options, placeholder, ...props }) {
  return <Field label={label}><select {...props}>
    {placeholder !== undefined && <option value="">{placeholder}</option>}
    {options.map(option => {
      const [value, text] = Array.isArray(option) ? option : [option, option]
      return <option key={value} value={value}>{text}</option>
    })}
  </select></Field>
}

export function SearchField({ label = 'Search by title', ...props }) {
  return <Field label={label} {...props} type="search" />
}

export function EventCard({ event }) {
  return <article className="event-card">
    <div className="event-card-top"><FormatIcon format={event.format} /><State value={event.state} /></div>
    <p className="eyebrow event-code">{event.code} <span>·</span> {event.format}</p>
    <h2><Link to={eventLink(event.code)}>{event.title}</Link></h2>
    <div className="event-card-bottom"><span><CalendarDays size={16} /> <span><small>Closes</small>{timeLabel(event.closing, true)}</span></span>
      <strong>{feeLabel(event.fee)}</strong></div>
  </article>
}

export function Counts({ values, labels = {} }) {
  return <div className="count-grid">{Object.entries(values).map(([key, value]) =>
    <div className="count" key={key}><span>{labels[key] ?? key}</span><strong>{value}</strong></div>)}</div>
}
