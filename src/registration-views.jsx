import { useEffect } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import {
  Choices, Counts, Empty, eventLink, Field, Notice, PageHeading, Pending, State, timeLabel, useMutation, useResource,
} from './common'

const active = entry => entry && ['Waiting', 'Confirmed'].includes(entry.status)
const registrationPath = '/participant/registration'

function submitForm(event, action) {
  event.preventDefault()
  action(Object.fromEntries(new FormData(event.currentTarget)))
}

function Feedback({ action }) {
  return <Notice error={action.error} message={action.message} />
}

function EntryRecord({ entry, children }) {
  return <article className="panel section-panel registration-record">
    <div className="section-heading">
      <h3><Link className="registration-link" to={eventLink(entry.code)}>{entry.code}</Link>{entry.teamName && ` · ${entry.teamName}`}</h3>
      <span className="role-tag">{entry.status}</span>
    </div>
    <dl className="detail-grid">
      <div><dt>Entry ID</dt><dd>{entry.id}</dd></div>
      <div><dt>Original roster</dt><dd>{entry.members.map(member => member.name).join(', ')}</dd></div>
      {entry.captain && <div><dt>Captain at submission</dt><dd>{entry.captain.name}</dd></div>}
      <div><dt>Submitted</dt><dd>{timeLabel(entry.submittedAt)}</dd></div>
      {entry.confirmedAt && <div><dt>Confirmed</dt><dd>{timeLabel(entry.confirmedAt)}</dd></div>}
      {entry.reason && <div><dt>Withdrawal reason</dt><dd>{entry.reason}</dd></div>}
    </dl>
    {children}
  </article>
}

export function Registration({ user }) {
  const { code } = useParams()
  const resource = useResource(registrationPath)
  const data = resource.data
  const action = useMutation(resource.reload)
  const events = data?.events.filter(event => !code || event.code === code)
  const open = new Set(data?.events.filter(event => event.state === 'Open').map(event => event.code))
  return <>
    <PageHeading title="Registration" festival={data?.festival} showClock />
    {code && <Link className="back-link" to="/registration">All event registrations</Link>}
    {!data ? <Pending resource={resource} /> : <>
      <Counts values={{ Confirmed: data.confirmed, 'Remaining allowance': data.limit - data.confirmed, 'Unread notices': data.unread }} />
      <Feedback action={action} />
      <section className="section-space">
        <div className="section-heading"><h2>Event availability</h2><Link className="button secondary" to="/teams">My Teams</Link></div>
        {events.length ? <div className="event-grid">{events.map(event => {
          const team = data.teams.find(item => item.code === event.code)
          return <article className="event-card registration-record" key={event.code}>
            <div className="event-card-top"><p className="eyebrow">{event.code} · {event.format}</p><State value={event.state} /></div>
            <h2><Link to={eventLink(event.code)}>{event.title}</Link></h2>
            <p>{event.vacancies} {event.vacancies === 1 ? 'vacancy' : 'vacancies'} · {event.queueSize} waiting</p>
            <p className="muted">My status <strong>{event.personal?.status ?? 'No entry'}</strong></p>
            {event.state === 'Open' && !active(event.personal) && (event.format === 'Workshop' ?
              <button className="button primary self-start" disabled={action.busy} onClick={() =>
                action.run(`/participant/events/${event.code}/entries`, 'POST', {}, 'Entry decision recorded.')}>
                {event.vacancies ? 'Request a place' : 'Join waiting list'}</button> :
              <Link className="button secondary self-start" to={team ? `/teams#team-${team.id}` : '/teams'}>
                {team ? 'View team' : 'Form or join a team'}</Link>)}
          </article>
        })}</div> : <Empty>No published event matches this view.</Empty>}
      </section>
      <section className="section-space">
        <div className="section-heading"><h2>Entry history</h2></div>
        {data.entries.length ? <div className="record-list">{data.entries.map(entry =>
          <EntryRecord key={entry.id} entry={entry}>
            {entry.confirmedAt && <Link className="button secondary self-start" to={`/statements/${entry.id}`}>View statement</Link>}
            {active(entry) && open.has(entry.code) && (entry.captain?.id ?? entry.members[0].id) === user.id &&
              <button className="button secondary self-start" disabled={action.busy} onClick={() =>
                action.run(`/entries/${entry.id}/withdraw`, 'POST', {}, 'Entry withdrawn.')}>Withdraw entry</button>}
          </EntryRecord>)}</div> : <Empty>You have no entries yet.</Empty>}
      </section>
    </>}
  </>
}

function TeamCard({ team, event, user, action }) {
  const isCaptain = team.captain.id === user.id
  const open = event?.state === 'Open'
  const editable = open && !team.activeEntryId
  const url = `/participant/teams/${team.id}`
  return <article className="panel section-panel registration-record" id={`team-${team.id}`}>
    <div className="section-heading"><h3>{team.name} · <Link className="registration-link" to={eventLink(team.code)}>{team.code}</Link></h3>
      <span className="role-tag">{team.status}</span></div>
    <dl className="detail-grid">
      <div><dt>Captain</dt><dd>{team.captain.name}</dd></div>
      <div><dt>Accepted roster ({team.members.length}/4)</dt><dd>{team.members.map(member => member.name).join(', ')}</dd></div>
      <div><dt>Event availability</dt><dd>{event?.vacancies ?? 0} vacant · {event?.queueSize ?? 0} waiting</dd></div>
    </dl>
    <div>
      <h4>Outstanding invitations</h4>
      {team.invitations.length ? <ul className="registration-list">{team.invitations.map(invitation => <li key={invitation.id}>
        <span>{invitation.recipient.name} · {timeLabel(invitation.at)}</span>
        {isCaptain && editable && <button className="button secondary" disabled={action.busy} onClick={() =>
          action.run(`/participant/invitations/${invitation.id}`, 'PATCH', { decision: 'Revoked' }, 'Invitation revoked.')}>Revoke</button>}
      </li>)}</ul> : <p className="muted">No outstanding invitations.</p>}
    </div>
    {editable && isCaptain && <div className="form-grid team-forms">
      {team.members.length < 4 && <form className="form-stack" onSubmit={event => submitForm(event, values =>
        action.run(`${url}/invitations`, 'POST', values, 'Invitation sent.', () => event.target.reset()))}>
        <Field label="Participant email" name="email" type="email" required />
        <button className="button secondary self-start" disabled={action.busy}>Send invitation</button>
      </form>}
      {team.members.length > 1 && <form className="form-stack" onSubmit={event => submitForm(event, values =>
        action.run(`${url}/leadership`, 'POST', values, 'Captaincy transferred.'))}>
        <Choices label="New captain" name="memberId" placeholder="Select a member"
          options={team.members.filter(member => member.id !== user.id).map(member => [member.id, member.name])} required />
        <button className="button secondary self-start" disabled={action.busy}>Transfer captaincy</button>
      </form>}
    </div>}
    <div className="registration-actions">
      {editable && isCaptain && team.members.length >= 2 && <button className="button primary" disabled={action.busy} onClick={() =>
        action.run(`/participant/events/${team.code}/entries`, 'POST', { teamId: team.id }, 'Team entry decision recorded.')}>
        {event.vacancies ? 'Submit team entry' : 'Join waiting list as a team'}</button>}
      {editable && !isCaptain && <button className="button secondary" disabled={action.busy} onClick={() =>
        action.run(`${url}/leave`, 'POST', {}, 'You left the team.')}>Leave team</button>}
      {open && team.activeEntryId && isCaptain && <button className="button secondary" disabled={action.busy} onClick={() =>
        action.run(`/entries/${team.activeEntryId}/withdraw`, 'POST', {}, 'Team entry withdrawn.')}>Withdraw team entry</button>}
    </div>
  </article>
}

function InvitationHistory({ label, invitations, received, action }) {
  return <section className="section-space">
    <div className="section-heading"><h2>{label}</h2></div>
    {invitations.length ? <div className="record-list">{invitations.map(item => <article className="panel section-panel registration-record" key={item.id}>
      <div className="section-heading">
        <h3><Link className="registration-link" to={eventLink(item.code)}>{item.code}</Link> · {item.teamName}</h3>
        <span className="role-tag">{item.status}</span>
      </div>
      <dl className="detail-grid">
        <div><dt>Sender</dt><dd>{item.sender.name}</dd></div>
        <div><dt>Recipient</dt><dd>{item.recipient.name}</dd></div>
        <div><dt>Sent</dt><dd>{timeLabel(item.at)}</dd></div>
        {item.resolvedAt && <div><dt>Resolved</dt><dd>{timeLabel(item.resolvedAt)}</dd></div>}
      </dl>
      {received && item.status === 'Pending' && <div className="registration-actions">
        {['Accepted', 'Declined'].map(decision => <button type="button" className={`button ${decision === 'Accepted' ? 'primary' : 'secondary'}`}
          key={decision} disabled={action.busy} onClick={() => action.run(
            `/participant/invitations/${item.id}`, 'PATCH', { decision }, `Invitation ${decision.toLowerCase()}.`)}>
          {decision === 'Accepted' ? 'Accept' : 'Decline'}</button>)}
      </div>}
    </article>)}</div> : <Empty>No invitations in this history.</Empty>}
  </section>
}

export function MyTeams({ user }) {
  const resource = useResource(registrationPath)
  const data = resource.data
  const action = useMutation(resource.reload)
  const { hash } = useLocation()
  useEffect(() => {
    if (data && hash) document.getElementById(hash.slice(1))?.scrollIntoView({ block: 'start' })
  }, [data, hash])
  const available = data?.events.filter(event => event.state === 'Open' && event.format === 'Competition'
    && !data.teams.some(team => team.code === event.code)) ?? []
  return <>
    <PageHeading title="My Teams" festival={data?.festival} showClock />
    {!data ? <Pending resource={resource} /> : <>
      <Feedback action={action} />
      {available.length > 0 && <form className="panel section-panel form-stack" onSubmit={event => submitForm(event, values =>
        action.run('/participant/teams', 'POST', values, 'Team formed.', () => event.target.reset()))}>
        <h2>Form a team</h2>
        <div className="form-grid">
          <Choices label="Competition" name="code" placeholder="Choose a competition"
            options={available.map(event => [event.code, `${event.code} · ${event.title}`])} required />
          <Field label="Team name" name="name" maxLength={160} required />
        </div>
        <button className="button primary self-start" disabled={action.busy}>Form team</button>
      </form>}
      <section className="section-space">
        <div className="section-heading"><h2>Your teams</h2></div>
        {data.teams.length ? <div className="record-list">{data.teams.map(team =>
          <TeamCard key={team.id} team={team} event={data.events.find(event => event.code === team.code)} user={user} action={action} />)}</div> :
          <Empty>You have not joined a team.</Empty>}
      </section>
      <InvitationHistory label="Invitations received" invitations={data.received} received action={action} />
      <InvitationHistory label="Invitations sent" invitations={data.sent} action={action} />
    </>}
  </>
}

export function Notices() {
  const resource = useResource(registrationPath)
  const action = useMutation(resource.reload)
  const data = resource.data
  return <>
    <PageHeading title="Notices" festival={data?.festival} showClock />
    {!data ? <Pending resource={resource} /> : <>
      <p className="muted" role="status">{data.unread} unread</p>
      <Feedback action={action} />
      {data.notices.length ? <div className="record-list section-space">{data.notices.map(notice => <article className="panel section-panel registration-record" key={notice.id}>
        <div className="section-heading"><h3>{notice.action}</h3>
          <span className="role-tag">{notice.read ? 'Read' : 'Unread'}</span></div>
        <p><Link className="registration-link" to={eventLink(notice.code)}>{notice.code}</Link>
          {notice.teamName && ` · ${notice.teamName}`} · {timeLabel(notice.at)}</p>
        {notice.entryId && <p className="eyebrow entry-reference">Entry {notice.entryId}</p>}
        {notice.reason && <p>Reason: {notice.reason}</p>}
        {!notice.read && <button className="button secondary self-start" disabled={action.busy} onClick={() =>
          action.run(`/participant/notices/${notice.id}`, 'PATCH', {})}>Mark as read</button>}
      </article>)}</div> : <div className="section-space"><Empty>You have no notices.</Empty></div>}
    </>}
  </>
}

export function EventEntries() {
  const { code } = useParams()
  const resource = useResource(`/organizer/events/${encodeURIComponent(code)}/entries`)
  const data = resource.data
  const action = useMutation(resource.reload)
  function renderEntry(entry, position) {
    return <EntryRecord key={entry.id} entry={entry}>
      {Number.isInteger(position) && <p>Queue position <strong>{position + 1}</strong> · Division <strong>{entry.division}</strong>
        {entry.blockers.length > 0 && <> · At allowance limit: <strong>{entry.blockers.map(member => member.name).join(', ')}</strong></>}
        {entry.scheduleConflicts?.length > 0 && <> · Session conflicts: <strong>{entry.scheduleConflicts.join(', ')}</strong></>}</p>}
      {active(entry) && data.event.state === 'Open' &&
        <form className="registration-actions owner-withdraw" onSubmit={event => submitForm(event, values =>
          action.run(`/entries/${entry.id}/withdraw`, 'POST', values, 'Entry withdrawn.'))}>
          <Field label="Withdrawal reason" name="reason" maxLength={1000} required />
          <button className="button secondary" disabled={action.busy}>Withdraw entry</button>
        </form>}
    </EntryRecord>
  }
  return <>
    <Link className="back-link" to="/manage-events">Manage Events</Link>
    <PageHeading title={`Entries for ${code}`} festival={data?.festival} showClock>{data?.event.title}</PageHeading>
    {!data ? <Pending resource={resource} /> : <>
      <Counts values={{ Capacity: data.event.capacity, Occupied: data.event.occupancy, Vacancies: data.event.vacancies, Waiting: data.event.queueSize }} />
      <Feedback action={action} />
      <section className="section-space">
        <div className="section-heading"><h2>Waiting list</h2><State value={data.event.state} /></div>
        {data.waiting.length ? <div className="record-list">{data.waiting.map(renderEntry)}</div> : <Empty>The waiting list is empty.</Empty>}
      </section>
      <section className="section-space">
        <div className="section-heading"><h2>Confirmed and past entries</h2></div>
        {data.entries.length ? <div className="record-list">{data.entries.map(entry => renderEntry(entry))}</div> : <Empty>No entries yet.</Empty>}
      </section>
    </>}
  </>
}
