import { useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeft, CalendarDays, ChevronLeft, ChevronRight, Clock3, Layers3, Ticket } from 'lucide-react'
import {
  api, Choices, dateLabel, destinations, Empty, EventCard, eventLink, feeLabel, Field, FormatIcon, formats, Notice,
  PageHeading, Pending, rangeLabel, SearchField, State, states, timeLabel, useResource,
} from './common'

export function Home({ user }) {
  const resource = useResource('/home')
  const { festival, profileId, total, deadlines } = resource.data ?? {}
  return <>
    <section className="hero" aria-label="Home">
      <div className="hero-content">
        <div className="hero-date"><CalendarDays size={16} />{resource.loading && !festival ? 'Three-day university festival' : rangeLabel(festival)}</div>
        <h1>{festival?.title ?? 'University Technology Festival'}</h1>
        <p>Three days of hands-on workshops, team competitions and campus innovation.</p>
        <div className="hero-actions">
          <Link className="button primary" to="/events">Browse Events</Link>
          {!user && <><Link className="button hero-secondary" to="/register">Register</Link><Link className="hero-signin" to="/sign-in">Sign In</Link></>}
          {user && <Link className="button hero-secondary" to={destinations[user.role]}>{user.role === 'judge' ? 'My Profile' : 'Dashboard'}</Link>}
        </div>
      </div>
    </section>
    <div className="home-stats" aria-label="Festival information">
      <div><span className="stat-icon purple"><CalendarDays size={21} /></span><span><small>Festival dates</small><strong>{festival ? rangeLabel(festival) : '—'}</strong></span></div>
      <div><span className="stat-icon blue"><Clock3 size={21} /></span><span><small>Current festival time</small><strong>{festival ? timeLabel(festival.clock, true) : '—'}</strong></span></div>
      <div><span className="stat-icon green"><Layers3 size={21} /></span><span><small>Published events</small><strong>{total ?? '—'}</strong></span></div>
      <div><span className="stat-icon orange"><Ticket size={21} /></span><span><small>Profile ID</small><strong>{profileId ?? 'P01'}</strong></span></div>
    </div>
    {resource.error && <Notice error={resource.error} />}
    <section className="deadlines" aria-labelledby="deadlines-heading">
      <div className="section-heading">
        <div><h2 id="deadlines-heading">Registration deadlines</h2><p>See which events are closing soon.</p></div>
        <Link className="button secondary" to="/events">View all events</Link>
      </div>
      {deadlines?.length > 0 && <div className="deadline-grid">{deadlines.map(event =>
        <article className="deadline-card" key={event.code}>
          <div className="event-card-top"><FormatIcon format={event.format} /><State value={event.state} /></div>
          <p className="eyebrow event-code">{event.code} <span>·</span> {event.format}</p>
          <h3><Link to={eventLink(event.code)}>{event.title}</Link></h3>
          <p className="deadline-time"><Clock3 size={15} /> {timeLabel(event.closing, true)}</p>
        </article>)}</div>}
      {deadlines?.length === 0 && <Empty>No upcoming registration deadlines.</Empty>}
    </section>
  </>
}

const sortOptions = [
  ['default', 'Default order'], ['fee-asc', 'Fee: low to high'], ['fee-desc', 'Fee: high to low'],
  ['closing-asc', 'Closing time: earliest first'], ['closing-desc', 'Closing time: latest first'],
]

export function Events() {
  const [params, setParams] = useSearchParams()
  const resource = useResource(`/events?${params}`)
  const data = resource.data
  function change(key, value) {
    const next = new URLSearchParams(params)
    if (value && !(key === 'sort' && value === 'default')) next.set(key, value)
    else next.delete(key)
    if (key !== 'page') next.delete('page')
    setParams(next, { replace: key !== 'page' })
  }
  return <>
    <PageHeading title="Events">Browse workshops and competitions in the festival program.</PageHeading>
    <section className="filters panel" aria-label="Catalog filters">
      <SearchField placeholder="e.g. robotics" value={params.get('search') ?? ''} onChange={e => change('search', e.target.value)} />
      <Choices label="Format" placeholder="All formats" options={formats} value={params.get('format') ?? ''} onChange={e => change('format', e.target.value)} />
      <Choices label="State" placeholder="All states" options={states} value={params.get('state') ?? ''} onChange={e => change('state', e.target.value)} />
      <Choices label="Sort by" options={sortOptions} value={params.get('sort') ?? 'default'} onChange={e => change('sort', e.target.value)} />
      <button type="button" className="button secondary" onClick={() => setParams({})}>Clear Filters</button>
    </section>
    {resource.loading || resource.error ? <Pending resource={resource} /> : data && <>
      <p className="result-count" role="status"><strong>{data.total}</strong> {data.total === 1 ? 'result' : 'results'}</p>
      {data.total === 0 ? <Empty>No events match these filters.</Empty> :
        <div className="event-grid">{data.events.map(event => <EventCard key={event.code} event={event} />)}</div>}
      {data.pageCount > 1 && <nav className="pagination" aria-label="Event pages">
        <button type="button" className="button secondary" disabled={data.page === 1} onClick={() => change('page', String(data.page - 1))}><ChevronLeft size={16} /> Previous</button>
        <span>Page {data.page} of {data.pageCount}</span>
        <button type="button" className="button secondary" disabled={data.page === data.pageCount} onClick={() => change('page', String(data.page + 1))}>Next <ChevronRight size={16} /></button>
      </nav>}
    </>}
  </>
}

export function EventDetails({ user }) {
  const { code } = useParams()
  const resource = useResource(`/events/${encodeURIComponent(code)}`)
  const event = resource.data?.event
  return <>
    <Link className="back-link" to="/events"><ArrowLeft size={17} /> Events</Link>
    <PageHeading title="Event Details" />
    {resource.loading || resource.error ? <Pending resource={resource} /> : event && <article className="panel detail">
      <div className="event-card-top"><FormatIcon format={event.format} /><State value={event.state} /></div>
      <p className="eyebrow event-code">{event.code} <span>·</span> {event.format}</p>
      <h2>{event.title}</h2>
      <p className="description">{event.description}</p>
      <dl className="detail-grid">
        <div><dt>Organizer</dt><dd>{event.organizerName}</dd></div>
        <div><dt>Format</dt><dd>{event.format}</dd></div>
        <div><dt>Capacity</dt><dd>{event.capacity} {event.format === 'Workshop' ? 'attendees' : 'teams'}</dd></div>
        <div><dt>Entry fee</dt><dd>{feeLabel(event.fee)}</dd></div>
        <div><dt>Opening time</dt><dd>{timeLabel(event.opening)}</dd></div>
        <div><dt>Closing time</dt><dd>{timeLabel(event.closing)}</dd></div>
        <div><dt>Registration state</dt><dd>{event.state}</dd></div>
        <div><dt>Vacancies</dt><dd>{event.vacancies}</dd></div>
        <div><dt>Waiting list</dt><dd>{event.queueSize}</dd></div>
        <div><dt>Festival session</dt><dd>{event.allocation
          ? `${dateLabel(event.allocation.day)} · ${event.allocation.start}–${event.allocation.end} PKT`
          : event.canceledAt ? 'Canceled' : 'Unscheduled'}</dd></div>
        {event.allocation && <div><dt>Venue</dt><dd>{event.allocation.venueName} ({event.allocation.venueCode})</dd></div>}
        {event.canceledAt && <div><dt>Cancellation</dt><dd>{event.cancellationReason} · {timeLabel(event.canceledAt)}</dd></div>}
      </dl>
      {user?.role === 'participant' && event.published &&
        <Link className="button primary section-space" to={`/registration/${event.code}`}>View registration</Link>}
    </article>}
  </>
}

export function AuthForm({ register = false, setUser }) {
  const navigate = useNavigate()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const action = register ? 'Register' : 'Sign In'
  async function submit(event) {
    event.preventDefault()
    const values = Object.fromEntries(new FormData(event.currentTarget))
    setBusy(true)
    setError('')
    try {
      const { user } = await api(register ? '/register' : '/sign-in', 'POST', values)
      setUser(user)
      navigate(destinations[user.role], { replace: true })
    } catch (failure) {
      setError(failure.message)
    } finally {
      setBusy(false)
    }
  }
  return <div className="form-page">
    <PageHeading title={action}>{register ? 'Create a participant account for the festival.' : 'Access your festival account.'}</PageHeading>
    <form className="panel form-stack" onSubmit={submit}>
      {register && <Field label="Name" name="name" autoComplete="name" required />}
      <Field label="Email" name="email" type="email" autoComplete="email" required />
      <Field label="Password" name="password" type="password" autoComplete={register ? 'new-password' : 'current-password'} required />
      {register && <>
        <Field label="University" name="university" autoComplete="organization" required />
        <Choices label="Academic division" name="division" options={['A', 'B', 'C']} placeholder="Select a division" required />
      </>}
      <Notice error={error} />
      <button className="button primary" disabled={busy}>{action}</button>
      <p className="form-switch">{register ? 'Already registered?' : 'New to the festival?'} <Link to={register ? '/sign-in' : '/register'}>{register ? 'Sign In' : 'Register'}</Link></p>
    </form>
  </div>
}
