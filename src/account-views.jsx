import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Plus, X } from 'lucide-react'
import {
  Choices, Counts, Empty, EventCard, eventLink, feeLabel, Field, formats, Notice, PageHeading, Pending,
  rangeLabel, roleNames, SearchField, State, timeLabel, useMutation, useResource,
} from './common'

function Identity({ user }) {
  return <dl className="detail-grid">
    <div><dt>Name</dt><dd>{user.name}</dd></div>
    <div><dt>Email</dt><dd>{user.email}</dd></div>
    <div><dt>Role</dt><dd>{roleNames[user.role]}</dd></div>
    {user.role === 'participant' && <>
      <div><dt>University</dt><dd>{user.university}</dd></div>
      <div><dt>Academic division</dt><dd>{user.division}</dd></div>
    </>}
  </dl>
}

export function ParticipantDashboard() {
  const resource = useResource('/participant')
  const data = resource.data
  return <>
    <PageHeading title="Participant Dashboard" festival={data?.festival} showClock />
    {!data ? <Pending resource={resource} /> : <>
      <section className="panel section-panel"><div className="section-heading"><h2>Personal details</h2><Link className="button secondary" to="/my-profile">My Profile</Link></div>
        <Identity user={data.user} /></section>
      <div className="registration-actions section-space">
        <Link className="button primary" to="/registration">Registration</Link>
        <Link className="button secondary" to="/teams">My Teams</Link>
        <Link className="button secondary" to="/notices">Notices</Link>
      </div>
      <section className="section-space"><div className="section-heading"><h2>Open events</h2><Link className="button secondary" to="/events">Browse Events</Link></div>
        {data.events.length ? <div className="event-grid">{data.events.map(event => <EventCard event={event} key={event.code} />)}</div> :
          <Empty>There are no events open for registration.</Empty>}
      </section>
    </>}
  </>
}

export function MyProfile({ user, setUser }) {
  const action = useMutation(({ user: updated }) => setUser(updated))
  function save(event) {
    event.preventDefault()
    action.run('/profile', 'PATCH', Object.fromEntries(new FormData(event.currentTarget)), 'Profile saved.')
  }
  return <>
    <PageHeading title="My Profile" />
    {user.role === 'judge' ? <section className="panel section-panel"><Identity user={user} /></section> :
      <form className="panel section-panel form-stack profile-form" onSubmit={save}>
        <div className="form-grid">
          <Field label="Name" name="name" defaultValue={user.name} required />
          <Field label="University" name="university" defaultValue={user.university} required />
          <Field label="Email" value={user.email} readOnly />
          <Field label="Academic division" value={user.division} readOnly />
        </div>
        <Notice error={action.error} message={action.message} />
        <button className="button primary self-start" disabled={action.busy}>Save</button>
      </form>}
  </>
}

export function OrganizerDashboard() {
  const resource = useResource('/organizer')
  const data = resource.data
  return <>
    <PageHeading title="Organizer Dashboard" festival={data?.festival} showClock>Review your event totals and manage your program.</PageHeading>
    {!data ? <Pending resource={resource} /> : <section className="section-space">
      <div className="section-heading"><h2>Your events by state</h2><Link className="button primary" to="/manage-events">Manage Events</Link></div>
      <Counts values={data.counts} />
    </section>}
  </>
}

function EventEditor({ event, close, onSaved }) {
  const dialog = useRef(null)
  const action = useMutation(onSaved)
  const locked = Boolean(event?.published && event.state !== 'Upcoming')
  useEffect(() => { dialog.current.showModal() }, [])
  function save(submitEvent) {
    submitEvent.preventDefault()
    const values = Object.fromEntries(new FormData(submitEvent.currentTarget))
    for (const key of ['capacity', 'fee']) {
      if (Object.hasOwn(values, key)) values[key] = Number(values[key])
    }
    action.run(event ? `/organizer/events/${event.code}` : '/organizer/events', event ? 'PATCH' : 'POST', values)
  }
  return <dialog className="dialog" ref={dialog} onCancel={close} onClose={close}>
    <form className="form-stack" onSubmit={save}>
      <div className="section-heading"><h2>{event ? `Edit ${event.code}` : 'Create Event'}</h2>
        <button aria-label="Close event editor" className="icon-button" type="button" onClick={close}><X size={21} /></button></div>
      {locked && <p className="muted">Registration has opened. You can edit the title and description.</p>}
      <div className="form-grid">
        <Field label="Event code" name="code" defaultValue={event?.code} pattern="[A-Z0-9]+" required readOnly={Boolean(event)} />
        <Choices label="Format" name="format" options={formats} defaultValue={event?.format ?? 'Workshop'} disabled={locked} />
      </div>
      <Field label="Title" name="title" defaultValue={event?.title} maxLength={160} required />
      <Field label="Description"><textarea name="description" rows={4} defaultValue={event?.description} maxLength={5000} required /></Field>
      <div className="form-grid">
        <Field label="Capacity" name="capacity" type="number" min="1" max="20" step="1" defaultValue={event?.capacity} disabled={locked} required />
        <Field label="Entry fee (PKR)" name="fee" type="number" min="0" max="4000" step="1" defaultValue={event?.fee} disabled={locked} required />
        <Field label="Opening time (PKT)" name="opening" type="datetime-local" step="60" defaultValue={event?.opening} disabled={locked} required />
        <Field label="Closing time (PKT)" name="closing" type="datetime-local" step="60" defaultValue={event?.closing} disabled={locked} required />
      </div>
      <Notice error={action.error} />
      <div className="button-row"><button type="button" className="button secondary" onClick={close}>Cancel</button>
        <button className="button primary" disabled={action.busy}>{event ? 'Save' : 'Create Event'}</button></div>
    </form>
  </dialog>
}

export function ManageEvents() {
  const [search, setSearch] = useState('')
  const [editor, setEditor] = useState(null)
  const [edited, setEdited] = useState('')
  const resource = useResource(`/organizer?search=${encodeURIComponent(search)}`)
  const action = useMutation(resource.reload)
  const data = resource.data
  function publish(event) {
    const verb = event.published ? 'unpublish' : 'publish'
    setEdited('')
    action.run(`/organizer/events/${event.code}/${verb}`, 'POST', {}, `${event.code} ${event.published ? 'unpublished' : 'published'}.`)
  }
  return <>
    <PageHeading title="Manage Events" festival={data?.festival} showClock />
    <div className="panel toolbar"><SearchField label="Search by title or code" placeholder="e.g. WS101" value={search} onChange={event => setSearch(event.target.value)} />
      <button type="button" className="button primary" onClick={() => { setEdited(''); setEditor({}) }}><Plus size={17} /> Create Event</button></div>
    <Notice error={action.error} message={edited || action.message} />
    {resource.loading || resource.error ? <Pending resource={resource} /> : data && (data.events.length ?
      <div className="record-list">{data.events.map(event => {
        const canPublish = data.festival.clock < event.opening
        return <article className="record panel" key={event.code}>
          <div className="record-title"><p className="eyebrow event-code">{event.code} <span>·</span> {event.format}</p>
            <h2><Link to={eventLink(event.code)}>{event.title}</Link></h2><p>{timeLabel(event.closing, true)} · {feeLabel(event.fee)}</p></div>
          <State value={event.state} />
          <div className="record-actions">
            <Link className="button secondary" to={`/manage-events/${event.code}/entries`}>Entries</Link>
            {event.published && <Link className="button secondary" to={`/manage-events/${event.code}/allocation`}>Allocation</Link>}
            {event.published && <Link className="button secondary" to={`/manage-events/${event.code}/attendance`}>Attendance</Link>}
            <button type="button" className="button secondary" disabled={Boolean(event.canceledAt)} onClick={() => { setEdited(''); setEditor({ event }) }}>Edit</button>
            <button type="button" className={`button ${event.published ? 'secondary' : 'primary'}`}
              disabled={action.busy || !canPublish || Boolean(event.allocation) || Boolean(event.canceledAt)} onClick={() => publish(event)}>{event.published ? 'Unpublish' : 'Publish'}</button>
            {!canPublish && <small>Registration opening time has passed.</small>}
          </div>
        </article>
      })}</div> : <Empty>No owned events match your search.</Empty>)}
    {editor && <EventEditor event={editor.event} close={() => setEditor(null)} onSaved={({ code }) => {
      setEdited(`${code} ${editor.event ? 'saved' : 'created'}.`)
      setEditor(null)
      resource.reload()
    }} />}
  </>
}

export function AdminDashboard() {
  const resource = useResource('/admin')
  const settings = useMutation(resource.reload)
  const clock = useMutation(resource.reload)
  const data = resource.data
  const festival = data?.festival
  function submit(action, path, method, message) {
    return event => {
      event.preventDefault()
      action.run(path, method, Object.fromEntries(new FormData(event.currentTarget)), message)
    }
  }
  return <>
    <PageHeading title="Admin Dashboard" festival={festival} showClock />
    {!data ? <Pending resource={resource} /> : <>
      <section className="section-space">
        <div className="section-heading"><h2>Accounts by role</h2><Link className="button secondary" to="/users">Users</Link></div>
        <Counts values={data.accounts} labels={roleNames} />
      </section>
      <section className="section-space">
        <div className="section-heading"><h2>Festival events by state</h2></div>
        <Counts values={data.counts} />
      </section>
      <div className="admin-grid section-space">
        <form className="panel section-panel form-stack" key={festival?.title + festival?.firstDate + festival?.datesLocked}
          onSubmit={submit(settings, '/admin/festival', 'PATCH', 'Festival settings saved.')}>
          <h2>Festival settings</h2>
          <Field label="Festival title" name="title" defaultValue={festival?.title} required />
          <Field label="First date" name="firstDate" type="date" defaultValue={festival?.firstDate} readOnly={festival?.datesLocked} required />
          {festival && <p className="muted">{rangeLabel(festival)}{festival.datesLocked && ' · Dates locked'}</p>}
          {!festival && <Field label="Initial festival clock (PKT)" name="clock" type="datetime-local" step="60" required />}
          <Notice error={settings.error} message={settings.message} />
          <button className="button primary self-start" disabled={settings.busy}>Save</button>
        </form>
        <form className="panel section-panel form-stack" key={festival?.clock ?? 'initial'}
          onSubmit={submit(clock, '/admin/clock', 'POST', 'Festival clock advanced.')}>
          <h2>Festival clock</h2>
          <p className="muted">The clock advances only when you select a later minute in Pakistan time.</p>
          <Field label="New festival clock (PKT)" name="clock" type="datetime-local" step="60" required disabled={!festival} />
          <Notice error={clock.error} message={clock.message} />
          <button className="button primary self-start" disabled={!festival || clock.busy}>Advance Clock</button>
        </form>
      </div>
      <section className="section-space">
        <div className="section-heading"><h2>Draft events</h2></div>
        {data.drafts.length ? <div className="event-grid">{data.drafts.map(event => <EventCard event={event} key={event.code} />)}</div>
          : <Empty>There are no draft events.</Empty>}
      </section>
    </>}
  </>
}

export function Users() {
  const [search, setSearch] = useState('')
  const [role, setRole] = useState('')
  const resource = useResource(`/admin/users?${new URLSearchParams({ search, role })}`)
  const action = useMutation(resource.reload)
  function create(event) {
    event.preventDefault()
    const form = event.currentTarget
    action.run('/admin/users', 'POST', Object.fromEntries(new FormData(form)), 'User created.', () => form.reset())
  }
  return <>
    <PageHeading title="Users">Find accounts and create organizer or judge access.</PageHeading>
    <div className="users-grid">
      <div>
        <div className="panel toolbar">
          <SearchField label="Search by name or email" value={search} onChange={e => setSearch(e.target.value)} />
          <Choices label="Role" placeholder="All roles" options={Object.entries(roleNames)} value={role} onChange={e => setRole(e.target.value)} />
        </div>
        {resource.loading || resource.error ? <Pending resource={resource} /> : resource.data?.users.length ?
          <ul className="panel users-list">{resource.data.users.map(user => <li key={user.id}>
            <span><strong>{user.name}</strong><span>{user.email}</span></span><span className="role-tag">{roleNames[user.role]}</span>
          </li>)}</ul> : <Empty>No accounts match your search.</Empty>}
      </div>
      <form className="panel section-panel form-stack" onSubmit={create}>
        <h2>Create User</h2>
        <Field label="Name" name="name" required />
        <Field label="Email" name="email" type="email" required />
        <Field label="Password" name="password" type="password" autoComplete="new-password" required />
        <Choices label="Role" name="role" placeholder="Select a role" options={Object.entries(roleNames).filter(([key]) => ['organizer', 'judge'].includes(key))} required />
        <Notice error={action.error} message={action.message} />
        <button className="button primary self-start" disabled={action.busy}>Create User</button>
      </form>
    </div>
  </>
}
