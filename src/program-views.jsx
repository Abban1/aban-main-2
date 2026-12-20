import { useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import {
  Choices, Counts, dateLabel, Empty, eventLink, Field, Notice, PageHeading, Pending, State,
  timeLabel, useOperation, useResource,
} from './common'

const criteria = ['Design', 'Execution', 'Impact']
const cash = value => `PKR ${(value ?? 0).toLocaleString('en-PK')}`
const decimal = value => (value / 100).toFixed(2)
const statementLink = id => `/statements/${id}`

function formValues(event) {
  event.preventDefault()
  return Object.fromEntries(new FormData(event.currentTarget))
}

function Feedback({ action }) {
  return <Notice error={action.error} message={action.message} />
}

function Session({ allocation }) {
  return allocation ? <span>{dateLabel(allocation.day)} · {allocation.start}–{allocation.end} PKT · {allocation.venueName} ({allocation.venueCode})</span>
    : <span>Unscheduled</span>
}

export function Program() {
  const [query, setQuery] = useSearchParams()
  const resource = useResource(`/program?${query}`)
  const data = resource.data
  function filter(key, value) {
    const next = new URLSearchParams(query)
    if (value) next.set(key, value)
    else next.delete(key)
    setQuery(next)
  }
  function listings(events) {
    return events.length ? <div className="record-list">{events.map(event =>
      <article className="panel section-panel registration-record" key={event.code}>
        <div className="section-heading">
          <h3><Link className="registration-link" to={eventLink(event.code)}>{event.code} · {event.title}</Link></h3>
          <State value={event.state} />
        </div>
        <p><Session allocation={event.allocation} /></p>
        <p className="muted">{event.format} · {event.vacancies} remaining {event.vacancies === 1 ? 'place' : 'places'}</p>
      </article>)}</div> : <Empty>No matching events.</Empty>
  }
  return <>
    <PageHeading title="Festival Program">Browse sessions by day and venue. Unscheduled events can still accept entries when registration is open.</PageHeading>
    {!data ? <Pending resource={resource} /> : <>
      <div className="panel toolbar">
        <Choices label="Day" options={data.days.map(day => [day, dateLabel(day)])} placeholder="All days"
          value={query.get('day') ?? ''} onChange={event => filter('day', event.target.value)} />
        <Choices label="Venue" options={data.venues.map(venue => [venue.code, venue.name])} placeholder="All venues"
          value={query.get('venue') ?? ''} onChange={event => filter('venue', event.target.value)} />
      </div>
      <section className="section-space"><div className="section-heading"><h2>Scheduled sessions</h2></div>{listings(data.scheduled)}</section>
      <section className="section-space"><div className="section-heading"><h2>Unscheduled and canceled events</h2></div>{listings(data.unscheduled)}</section>
    </>}
  </>
}

export function Agenda() {
  const resource = useResource('/participant/schedule')
  const data = resource.data
  const action = useOperation(resource.reload)
  return <>
    <PageHeading title="My Schedule" festival={data?.festival} showClock />
    {!data ? <Pending resource={resource} /> : <>
      <Feedback action={action} />
      {[['Confirmed sessions', data.scheduled], ['Unscheduled commitments', data.unscheduled],
        ['Waiting entries', data.waiting], ['Past entries', data.past]].map(([label, entries]) =>
        <section className="section-space" key={label}>
          <div className="section-heading"><h2>{label}</h2></div>
          {entries.length ? <div className="record-list">{entries.map(entry => <article className="panel section-panel registration-record" key={entry.id}>
            <h3><Link className="registration-link" to={eventLink(entry.code)}>{entry.code} · {entry.title}</Link></h3>
            <p>{entry.teamName && `${entry.teamName} · `}{entry.status} · <Session allocation={entry.allocation} /></p>
            {entry.confirmedAt && <Link className="button secondary self-start" to={statementLink(entry.id)}>View statement</Link>}
          </article>)}</div> : <Empty>No entries in this section.</Empty>}
        </section>)}
      <section className="section-space">
        <div className="section-heading"><h2>My results and appeals</h2></div>
        {data.results.length ? <div className="record-list">{data.results.map(item => <article className="panel section-panel registration-record" key={item.code}>
          <h3>{item.code} · {item.teamName}</h3>
          {item.eligible ? item.ranking
            ? <><p>Rank {item.ranking.rank} · Score {decimal(item.ranking.score)}</p><p>{criteria.map(key => `${key} ${decimal(item.ranking.criteria[key])}`).join(' · ')}</p></>
            : <p>Qualified. Results are awaiting publication.</p> : <p>Excluded. {item.reason}</p>}
          {item.appeal && <p>Appeal {item.appeal.status.toLowerCase()}{item.appeal.reason && ` · ${item.appeal.reason}`}</p>}
          {item.canAppeal && <form className="form-stack" onSubmit={event => action.send(`/results/${item.code}/appeals`, 'POST', formValues(event), 'Appeal filed.')}>
            <p>Appeals close at {timeLabel(item.deadline)}.</p>
            <Choices label="Criterion" name="criterion" options={criteria} />
            <Field label="Written grounds"><textarea name="grounds" required maxLength={2000} rows={3} /></Field>
            <button className="button primary self-start" disabled={action.busy}>File appeal</button>
          </form>}
        </article>)}</div> : <Empty>No finalized competition attendance yet.</Empty>}
      </section>
    </>}
  </>
}

export function Statement() {
  const { id } = useParams()
  const resource = useResource(`/statements/${id}`)
  const action = useOperation(resource.reload)
  const data = resource.data
  return <>
    <PageHeading title="Entry Statement">{data && `${data.code} · ${data.entryStatus}`}</PageHeading>
    {!data ? <Pending resource={resource} /> : <>
      <section className="panel section-panel registration-record">
        <h2>Invoice</h2>
        <p className="entry-reference">{data.entryId}</p>
        <Counts values={{ 'Original fee': cash(data.fee), Discount: `${data.discountPercent}% · ${cash(data.discount)}`,
          Charge: cash(data.charge), Verified: cash(data.verified), Balance: cash(data.balance),
          'Refund entitlement': cash(data.entitlement), 'Refund paid': cash(data.refundPaid), 'Refund due': cash(data.refundDue) }} />
        <p>{data.voided ? 'Voided' : data.settled ? 'Settled' : data.pending ? 'Payment pending' : 'Awaiting payment'}</p>
        <Feedback action={action} />
        {data.canPay && <form className="registration-actions owner-withdraw" onSubmit={event =>
          action.send(`/statements/${id}/payments`, 'POST', { ...formValues(event), amount: data.balance }, 'Simulated payment submitted.')}>
          <Field label="Payment reference" name="reference" required maxLength={160} />
          <button className="button primary" disabled={action.busy}>Submit simulated payment of {cash(data.balance)}</button>
        </form>}
      </section>
      <PaymentHistory data={data} />
    </>}
  </>
}

function PaymentHistory({ data }) {
  return <div className="admin-grid section-space">
    <section className="panel section-panel registration-record">
      <h3>Payment history</h3>
      {data.payments.length ? <ul className="registration-list">{data.payments.map(payment => <li key={payment.key}>
        <span>{payment.reference} · {cash(payment.amount)} · {payment.status} · {timeLabel(payment.submittedAt)}
          {payment.decidedAt && ` · decided ${timeLabel(payment.decidedAt)}`}{payment.reason && ` · ${payment.reason}`}</span>
      </li>)}</ul> : <p className="muted">No payment submissions.</p>}
    </section>
    <section className="panel section-panel registration-record">
      <h3>Refund installments</h3>
      {data.refunds.length ? <ul className="registration-list">{data.refunds.map(refund => <li key={refund.key}>
        <span>{refund.transactionId} · {cash(refund.amount)} · {timeLabel(refund.at)}</span>
      </li>)}</ul> : <p className="muted">No installments paid.</p>}
    </section>
  </div>
}

export function Results() {
  const [query, setQuery] = useSearchParams()
  const code = query.get('event') ?? ''
  const version = query.get('version') ?? ''
  const resource = useResource(code ? `/results/${encodeURIComponent(code)}${version ? `?version=${encodeURIComponent(version)}` : ''}` : '/results')
  const data = resource.data
  return <>
    <PageHeading title="Competition Results">Select a competition and publication version to see its ranking.</PageHeading>
    {!data ? <Pending resource={resource} /> : <>
      <div className="panel toolbar">
        <Choices label="Competition" value={code} placeholder="Select a competition"
          options={data.competitions.map(item => [item.code, `${item.code} · ${item.title}`])}
          onChange={event => setQuery(event.target.value ? { event: event.target.value } : {})} />
        {data.ranking && <Choices label="Publication version" value={data.ranking.version}
          options={data.versions.map(item => [item.version, `Version ${item.version} · ${timeLabel(item.at)}`])}
          onChange={event => setQuery({ event: code, version: event.target.value })} />}
      </div>
      {data.ranking ? <div className="panel section-panel table-scroll">
        <table><thead><tr><th>Rank</th><th>Team</th>{criteria.map(key => <th key={key}>{key}</th>)}<th>Score</th></tr></thead>
          <tbody>{data.ranking.rows.map(row => <tr key={row.rank}><td>{row.rank}</td><td>{row.teamName}</td>
            {criteria.map(key => <td key={key}>{decimal(row.criteria[key])}</td>)}<td><strong>{decimal(row.score)}</strong></td></tr>)}</tbody></table>
      </div> : <Empty>{data.competitions.length ? 'Choose a competition to view its ranking.' : 'No competition results have been published.'}</Empty>}
    </>}
  </>
}

export function Allocation() {
  const { code } = useParams()
  const endpoint = `/organizer/events/${code}/allocation`
  const resource = useResource(endpoint)
  const action = useOperation(resource.reload)
  const data = resource.data
  const current = data?.allocation
  const start = data?.festival?.firstDate
  const days = start ? Array.from({ length: 3 }, (_, index) => {
    const date = new Date(`${start}T00:00Z`)
    date.setUTCDate(date.getUTCDate() + index)
    const iso = date.toISOString().slice(0, 10)
    return [iso, dateLabel(iso)]
  }) : []
  return <>
    <Link className="back-link" to="/manage-events">Manage Events</Link>
    <PageHeading title={`Allocation for ${code}`} festival={data?.festival} showClock>{data?.event.title}</PageHeading>
    {!data ? <Pending resource={resource} /> : <>
      <Feedback action={action} />
      <div className="panel section-panel registration-record"><h2>Current allocation</h2>
        <p><Session allocation={current} />{current && ` · Version ${current.version}`}</p>
        {data.assigned.length > 0 && <p>Judges · {data.assigned.map(judge => judge.name).join(', ')}</p>}
        <button className="button secondary self-start" onClick={resource.reload}>Reload current allocation</button>
      </div>
      {!data.event.canceledAt && <form className="panel section-panel form-stack section-space" key={current?.version ?? 0}
        onSubmit={event => {
          const values = formValues(event)
          const judgeIds = data.event.format === 'Competition' ? [values.judge1, values.judge2, values.judge3] : []
          action.send(endpoint, 'PUT', { version: current?.version ?? 0, judgeIds,
            venueCode: values.venueCode, day: values.day, start: values.start, end: values.end }, 'Allocation saved.')
        }}>
        <h2>{current ? 'Update allocation' : 'Allocate session'}</h2>
        <p className="muted">Requires {data.event.capacity * (data.event.format === 'Competition' ? 4 : 1)} venue seats. Times use half-hour increments in PKT.</p>
        <div className="form-grid">
          <Choices label="Venue" name="venueCode" defaultValue={current?.venueCode} placeholder="Choose a venue"
            options={data.venues.map(venue => [venue.code, `${venue.name} · ${venue.seats} seats`])} required />
          <Choices label="Festival day" name="day" defaultValue={current?.day} placeholder="Choose a day" options={days} required />
          <Field label="Starts (PKT)" name="start" type="time" min="09:00" max="18:00" step="1800" defaultValue={current?.start} required />
          <Field label="Ends (PKT)" name="end" type="time" min="09:00" max="18:00" step="1800" defaultValue={current?.end} required />
          {data.event.format === 'Competition' && [1, 2, 3].map(number => <Choices key={number} label={`Judge ${number}`}
            name={`judge${number}`} defaultValue={data.assigned[number - 1]?.id} placeholder="Select a judge"
            options={data.judges.map(judge => [judge.id, judge.name])} required />)}
        </div>
        <button className="button primary self-start" disabled={action.busy}>Save allocation</button>
      </form>}
    </>}
  </>
}

export function Attendance() {
  const { code } = useParams()
  const endpoint = `/organizer/events/${code}/attendance`
  const resource = useResource(endpoint)
  const action = useOperation(resource.reload)
  const data = resource.data
  function save(event) {
    const values = formValues(event)
    const finalize = event.nativeEvent.submitter?.value === 'finalize'
    const decisions = Object.entries(values).filter(([, decision]) => decision).map(([key, decision]) => {
      const [entryId, memberId] = key.split('/')
      return { entryId, memberId, decision }
    })
    action.send(endpoint, 'PUT', { decisions, finalize }, finalize ? 'Attendance finalized.' : 'Attendance saved.')
  }
  return <>
    <Link className="back-link" to="/manage-events">Manage Events</Link>
    <PageHeading title={`Attendance for ${code}`} festival={data?.festival} showClock>{data?.event.title}</PageHeading>
    {!data ? <Pending resource={resource} /> : <>
      <Feedback action={action} />
      <section className="panel section-panel registration-record">
        <p><Session allocation={data.session} /> · Attendance {data.status.toLowerCase()}</p>
        {data.status === 'Not opened' && <button className="button primary self-start"
          disabled={action.busy || !data.session || data.festival.clock < data.event.closing || Boolean(data.event.canceledAt)}
          onClick={() => action.send(endpoint, 'POST', {}, 'Attendance opened.')}>Open attendance</button>}
      </section>
      {data.status !== 'Not opened' && <form className="panel section-panel form-stack section-space" onSubmit={save}>
        <h2>Confirmed roster</h2>
        {data.entries.length ? data.entries.map(entry => <fieldset className="program-fieldset" key={entry.id}>
          <legend>{entry.teamName ?? 'Workshop entry'} · {entry.settled ? 'Settled' : 'Unsettled'}</legend>
          {entry.members.map(member => {
            const saved = data.decisions.find(row => row.entryId === entry.id && row.memberId === member.id)?.decision ?? ''
            const label = `${member.name}${entry.captain?.id === member.id ? ' (captain)' : ''}`
            return data.status === 'Open' ? <Choices key={member.id} label={label} name={`${entry.id}/${member.id}`}
              defaultValue={saved} placeholder="Select a decision" options={entry.settled ? ['Present', 'Absent'] : ['Absent']} />
              : <p key={member.id}>{label} · {saved}</p>
          })}
        </fieldset>) : <p>No confirmed entries.</p>}
        {data.status === 'Open' && <div className="registration-actions">
          <button className="button secondary" disabled={action.busy}>Save attendance</button>
          <button className="button primary" value="finalize" disabled={action.busy}>Finalize attendance</button>
        </div>}
      </form>}
      {data.status === 'Final' && data.event.format === 'Competition' && <section className="panel section-panel section-space registration-record">
        <h2>Competition eligibility</h2>
        {data.eligibility.map(item => <p key={item.entryId}>{item.teamName} · {item.eligible ? 'Qualified' : item.reason}</p>)}
        {data.publication ? <Link className="button secondary self-start" to={`/results?event=${code}`}>View published results</Link> :
          <button className="button primary self-start" disabled={!data.evaluationsComplete || action.busy}
            onClick={() => action.send(`/organizer/events/${code}/results`, 'POST', {}, 'Results published.')}>Publish results</button>}
        {!data.publication && !data.evaluationsComplete && <p className="muted">Publishing requires a qualifying team and three submitted evaluations for every qualifying team.</p>}
      </section>}
    </>}
  </>
}

function JudgeScores({ competition, team, action }) {
  const evaluation = competition.evaluations.find(item => item.entryId === team.entryId)
  const last = evaluation?.versions.at(-1)
  const saved = evaluation?.draft?.scores ?? last?.scores
  return <form className="panel section-panel form-stack" onSubmit={event => {
    const values = formValues(event)
    const submit = event.nativeEvent.submitter?.value === 'submit'
    const scores = Object.fromEntries(criteria.map(key => [key, values[key] === '' ? null : Number(values[key])]))
    action.send(`/judge/competitions/${competition.code}/teams/${team.entryId}`, 'PUT', { scores, submit },
      submit ? 'Evaluation submitted.' : 'Private draft saved.')
  }}>
    <h3>{team.teamName}</h3>
    <p>{last ? `Submitted version ${last.version} · ${timeLabel(last.at)}` : 'Awaiting submission'}
      {evaluation?.draft && ' · Private draft saved'}</p>
    <div className="form-grid">
      {criteria.map(key => <Field key={key} label={key} name={key} type="number" min="0" max="100" step="1"
        defaultValue={saved?.[key]} readOnly={competition.published} />)}
    </div>
    {evaluation?.versions.length > 0 && <details><summary>My submitted versions</summary>
      <ol>{evaluation.versions.map(version => <li key={version.version}>{timeLabel(version.at)} · {criteria.map(key =>
        `${key} ${version.scores[key]}`).join(' · ')}</li>)}</ol></details>}
    {!competition.published && <div className="registration-actions">
      <button className="button secondary" disabled={action.busy}>Save private draft</button>
      <button className="button primary" value="submit" disabled={action.busy}>Submit evaluation</button>
    </div>}
  </form>
}

export function Judging() {
  const resource = useResource('/judge/competitions')
  const action = useOperation(resource.reload)
  const data = resource.data
  return <>
    <PageHeading title="Judging" festival={data?.festival} showClock />
    {!data ? <Pending resource={resource} /> : <>
      <Feedback action={action} />
      {data.competitions.length ? data.competitions.map(competition => <section className="section-space" key={competition.code}>
        <div className="section-heading"><div><h2>{competition.code} · {competition.title}</h2><p><Session allocation={competition.session} /></p></div>
          <span className="role-tag">{competition.evaluations.filter(item => item.versions.length).length}/{competition.teams.length} submitted</span></div>
        {competition.teams.length ? <div className="record-list">{competition.teams.map(team =>
          <JudgeScores key={team.entryId} competition={competition} team={team} action={action} />)}</div> : <Empty>
          {competition.attendance === 'Final' ? 'No teams qualified.' : 'Eligible teams appear after attendance is final.'}</Empty>}
      </section>) : <Empty>No competitions are assigned to you.</Empty>}
    </>}
  </>
}

export function Venues() {
  const resource = useResource('/admin/venues')
  const action = useOperation(resource.reload)
  const data = resource.data
  function save(event, venue) {
    const form = event.currentTarget
    const values = formValues(event)
    action.send(venue ? `/admin/venues/${venue.code}` : '/admin/venues', venue ? 'PUT' : 'POST',
      { ...values, seats: Number(values.seats) }, 'Venue saved.', () => { if (!venue) form.reset() })
  }
  function fields(venue) {
    return <div className="form-grid">
      <Field label="Venue code" name="code" defaultValue={venue?.code} required readOnly={Boolean(venue)} />
      <Field label="Venue name" name="name" required defaultValue={venue?.name} />
      <Field label="Seats" name="seats" type="number" min="1" step="1" required defaultValue={venue?.seats} />
    </div>
  }
  return <>
    <PageHeading title="Venues" festival={data?.festival} showClock />
    <Feedback action={action} />
    {!data ? <Pending resource={resource} /> : <>
      <form className="panel section-panel form-stack" onSubmit={event => save(event)}>
        <h2>Add a venue</h2>{fields()}<button className="button primary self-start" disabled={action.busy}>Create venue</button>
      </form>
      <div className="record-list section-space">{data.venues.map(venue =>
        <form className="panel section-panel form-stack" key={venue.code} onSubmit={event => save(event, venue)}>
          <h2>{venue.code} · {venue.name}</h2>{fields(venue)}
          <button className="button secondary self-start" disabled={action.busy}>Save venue</button>
        </form>)}</div>
    </>}
  </>
}

export function Finance() {
  const [params, setParams] = useSearchParams()
  const resource = useResource(`/admin/finance?${params}`)
  const action = useOperation(resource.reload)
  const data = resource.data
  function filter(key, value) {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    setParams(next, { replace: true })
  }
  return <>
    <PageHeading title="Finance" festival={data?.festival} showClock />
    <Feedback action={action} />
    {!data ? <Pending resource={resource} /> : <>
      <div className="panel toolbar">
        <Choices label="Organizer" placeholder="All organizers" value={params.get('organizer') ?? ''}
          options={data.organizers.map(item => [item.id, item.name])} onChange={event => filter('organizer', event.target.value)} />
        <Choices label="Event" placeholder="All events" value={params.get('code') ?? ''}
          options={data.events.map(item => [item.code, `${item.code} · ${item.title}`])} onChange={event => filter('code', event.target.value)} />
        <Field label="Find by entry ID or payment reference" type="search" value={params.get('search') ?? ''}
          onChange={event => filter('search', event.target.value)} />
      </div>
      <Counts values={{ ...data.totals.entries, 'Verified receipts': cash(data.totals.receipts), 'Refunds paid': cash(data.totals.refundsPaid),
        'Refunds outstanding': cash(data.totals.refundsOutstanding), 'Net cash retained': cash(data.totals.net) }} />
      <section className="section-space">
        <div className="section-heading"><h2>Entry statements</h2></div>
        {data.statements.length ? <div className="record-list">{data.statements.map(item => <article className="panel section-panel registration-record" key={item.entryId}>
          <div className="section-heading">
            <h3><Link className="registration-link" to={statementLink(item.entryId)}>{item.code} · {item.entryStatus}</Link></h3>
            <span className="role-tag">{item.voided ? 'Voided' : item.settled ? 'Settled' : item.pending ? 'Pending' : 'Unpaid'}</span>
          </div>
          <p className="entry-reference">{item.entryId}</p>
          <p>Charge {cash(item.charge)} · Verified {cash(item.verified)} · Balance {cash(item.balance)} · Refund due {cash(item.refundDue)}</p>
          {item.payments.filter(payment => payment.status === 'Pending').map(payment => <form className="registration-actions owner-withdraw"
            key={payment.key} onSubmit={event => {
              const values = formValues(event)
              const decision = event.nativeEvent.submitter?.value ?? 'Verified'
              action.send(`/admin/statements/${item.entryId}/decisions`, 'POST', { ...values, reference: payment.reference, decision }, 'Payment decision recorded.')
            }}>
            <Field label={`Rejection reason for ${payment.reference}`} name="reason" maxLength={1000} />
            <button className="button primary" value="Verified" disabled={action.busy}>Verify</button>
            <button className="button secondary" value="Rejected" disabled={action.busy}>Reject</button>
          </form>)}
          {item.refundDue > 0 && <form className="registration-actions owner-withdraw"
            onSubmit={event => {
              const values = formValues(event)
              action.send(`/admin/statements/${item.entryId}/refunds`, 'POST', { ...values, amount: Number(values.amount) }, 'Refund installment paid.')
            }}>
            <Field label="Transaction ID" name="transactionId" required />
            <Field label="Refund amount (PKR)" name="amount" type="number" min="1" max={item.refundDue} step="1" required />
            <button className="button primary" disabled={action.busy}>Pay refund installment</button>
          </form>}
        </article>)}</div> : <Empty>No statements match these filters.</Empty>}
      </section>
    </>}
  </>
}

export function Operations() {
  const [filters, setFilters] = useState({ code: '', action: '' })
  const resource = useResource(`/admin/operations?${new URLSearchParams(filters)}`)
  const action = useOperation(resource.reload)
  const data = resource.data
  return <>
    <PageHeading title="Event Operations" festival={data?.festival} showClock />
    <Feedback action={action} />
    {!data ? <Pending resource={resource} /> : <>
      <form className="panel section-panel form-stack" onSubmit={event => {
        const { code, ...values } = formValues(event)
        action.send(`/admin/events/${code}/cancel`, 'POST', values, 'Event canceled.')
      }}>
        <h2>Cancel a published event</h2>
        <Choices label="Event" name="code" required placeholder="Select an event"
          options={data.events.filter(event => event.canCancel).map(item => [item.code, `${item.code} · ${item.title}`])} />
        <Field label="Cancellation reason (optional)" name="reason" maxLength={1000} />
        <button className="button secondary self-start" disabled={action.busy}>Cancel event</button>
      </form>
      <section className="section-space">
        <div className="section-heading"><h2>Appeals</h2></div>
        {data.appeals.length ? <div className="record-list">{data.appeals.map(appeal => <article className="panel section-panel registration-record" key={appeal.id}>
          <h3>{appeal.code} · {appeal.teamName} · {appeal.criterion}</h3>
          <p>{appeal.status} · Filed {timeLabel(appeal.filedAt)} by {appeal.appellant.name}</p><p>{appeal.grounds}</p>
          <p>Current ranking version {appeal.current.version}</p>
          <ol>{appeal.current.rows.map(row => <li key={row.entryId}>{row.teamName} · {decimal(row.score)}
            {row.entryId === appeal.entryId && ` · ${appeal.criterion} ${decimal(row.criteria[appeal.criterion])}`}</li>)}</ol>
          {appeal.reason && <p>{appeal.reason}</p>}
          {appeal.status === 'Pending' && <form className="form-stack" key={appeal.current.version} onSubmit={event => {
            const values = formValues(event)
            const decision = event.nativeEvent.submitter?.value ?? 'Rejected'
            action.send(`/admin/appeals/${appeal.id}/rulings`, 'POST', { reason: values.reason, decision,
              version: appeal.current.version, certifiedScore: values.certifiedScore === '' ? null : Number(values.certifiedScore) }, 'Appeal ruled.')
          }}>
            <Field label="Ruling reason"><textarea name="reason" required maxLength={2000} rows={3} /></Field>
            <Field label="Certified score (for acceptance)" name="certifiedScore" type="number" min="0" max="100" step="1" />
            <div className="registration-actions">
              <button className="button primary" value="Accepted" disabled={action.busy}>Accept and republish</button>
              <button className="button secondary" value="Rejected" disabled={action.busy}>Reject appeal</button>
            </div>
          </form>}
        </article>)}</div> : <Empty>No appeals have been filed.</Empty>}
      </section>
      <section className="section-space">
        <div className="section-heading"><h2>Audit trail</h2></div>
        <div className="panel toolbar">
          <Choices label="Event" placeholder="All events" value={filters.code} options={data.events.map(item => item.code)}
            onChange={event => setFilters({ ...filters, code: event.target.value })} />
          <Choices label="Action" placeholder="All actions" value={filters.action} options={data.actions}
            onChange={event => setFilters({ ...filters, action: event.target.value })} />
        </div>
        {data.audit.length ? <div className="record-list">{data.audit.map(item => <details className="panel section-panel audit-item" key={item.id}>
          <summary>{item.action} · {item.code ?? 'Venue'} · {item.actor.name} · {timeLabel(item.at)}</summary>
          <div className="form-grid"><div><h4>Before</h4><pre>{JSON.stringify(item.before, null, 2)}</pre></div>
            <div><h4>After</h4><pre>{JSON.stringify(item.after, null, 2)}</pre></div></div>
        </details>)}</div> : <Empty>No matching audit records.</Empty>}
      </section>
    </>}
  </>
}
