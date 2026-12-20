import { useEffect, useState } from 'react'
import { Link, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { LogOut, Menu, X } from 'lucide-react'
import { api, Brand, Empty, initial, Notice, PageHeading, Pending, roleNames } from './common'
import { AuthForm, EventDetails, Events, Home } from './public-views'
import { AdminDashboard, ManageEvents, MyProfile, OrganizerDashboard, ParticipantDashboard, Users } from './account-views'
import { EventEntries, MyTeams, Notices, Registration } from './registration-views'
import { Agenda, Allocation, Attendance, Finance, Judging, Operations, Program, Results, Statement, Venues } from './program-views'

const roleLinks = {
  participant: [['/participant-dashboard', 'Participant Dashboard'], ['/registration', 'Registration'],
    ['/teams', 'My Teams'], ['/agenda', 'My Schedule'], ['/notices', 'Notices'], ['/my-profile', 'My Profile']],
  organizer: [['/organizer-dashboard', 'Organizer Dashboard'], ['/manage-events', 'Manage Events']],
  admin: [['/admin-dashboard', 'Admin Dashboard'], ['/users', 'Users'], ['/venues', 'Venues'],
    ['/finance', 'Finance'], ['/operations', 'Event Operations']],
  judge: [['/judging', 'Judging'], ['/my-profile', 'My Profile']],
}

function Gate({ session, roles, children }) {
  if (session.loading || session.error) return <Pending resource={session} />
  if (!session.user) return <><PageHeading title="Sign In">Sign in to access this view.</PageHeading>
    <Link className="button primary" to="/sign-in">Sign In</Link></>
  if (!roles.includes(session.user.role)) return <><PageHeading title="Access denied" />
    <Notice error="Your account does not have access to this view." /></>
  return children
}

export function App() {
  const [session, setSession] = useState(initial)
  const [menuOpen, setMenuOpen] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const [signOutError, setSignOutError] = useState('')
  const location = useLocation()
  const navigate = useNavigate()
  const user = session.user
  function setUser(updated) {
    setSession({ user: updated, loading: false, error: '' })
  }
  useEffect(() => {
    const controller = new AbortController()
    api('/session', 'GET', undefined, controller.signal).then(({ user: current }) => setUser(current))
      .catch(error => {
        if (!controller.signal.aborted) setSession({ user: null, loading: false, error: error.message })
      })
    return () => controller.abort()
  }, [])
  useEffect(() => {
    setMenuOpen(false)
    window.scrollTo(0, 0)
  }, [location.pathname])

  async function signOut() {
    setSigningOut(true)
    setSignOutError('')
    try {
      await api('/sign-out', 'POST', {})
      setUser(null)
      setMenuOpen(false)
      navigate('/', { replace: true })
    } catch (error) {
      setSignOutError(error.message)
    } finally {
      setSigningOut(false)
    }
  }

  return <div className="app-shell">
    <a className="skip-link" href="#main">Skip to content</a>
    <header className="site-header">
      <div className="header-inner">
        <Brand />
        <button className="mobile-toggle icon-button" type="button" aria-label={menuOpen ? 'Close navigation' : 'Open navigation'}
          aria-expanded={menuOpen} aria-controls="main-navigation" onClick={() => setMenuOpen(open => !open)}>
          {menuOpen ? <X size={24} /> : <Menu size={24} />}
        </button>
        <nav className={`navigation ${menuOpen ? 'expanded' : ''}`} id="main-navigation" aria-label="Main navigation">
          <div className="nav-links"><NavLink to="/" end onClick={() => setMenuOpen(false)}>Home</NavLink>
            <NavLink to="/events" onClick={() => setMenuOpen(false)}>Events</NavLink>
            <NavLink to="/program" onClick={() => setMenuOpen(false)}>Program</NavLink>
            <NavLink to="/results" onClick={() => setMenuOpen(false)}>Results</NavLink>
            {user && roleLinks[user.role].map(([path, label]) => <NavLink to={path} key={path} onClick={() => setMenuOpen(false)}>{label}</NavLink>)}</div>
          <div className="nav-account">
            {user ? <>
              <span className="role-tag">{roleNames[user.role]}</span>
              <button className="button secondary" type="button" onClick={signOut} disabled={signingOut}><LogOut size={16} /> Sign Out</button>
            </> : !session.loading && <><NavLink className="nav-signin" to="/sign-in">Sign In</NavLink>
              <NavLink className="button primary" to="/register">Register</NavLink></>}
          </div>
        </nav>
      </div>
    </header>
    <main id="main" className={`main ${location.pathname === '/' ? 'home-main' : ''}`} tabIndex={-1}>
      <Notice error={signOutError} />
      <Routes>
        <Route path="/" element={<Home user={user} />} />
        <Route path="/events" element={<Events />} />
        <Route path="/program" element={<Program />} />
        <Route path="/results" element={<Results />} />
        <Route path="/events/:code" element={<EventDetails user={user} key={user?.id ?? 'public'} />} />
        <Route path="/sign-in" element={<AuthForm key="sign-in" setUser={setUser} />} />
        <Route path="/register" element={<AuthForm key="register" register setUser={setUser} />} />
        <Route path="/participant-dashboard" element={<Gate session={session} roles={['participant']}><ParticipantDashboard /></Gate>} />
        <Route path="/registration/:code?" element={<Gate session={session} roles={['participant']}><Registration user={user} /></Gate>} />
        <Route path="/teams" element={<Gate session={session} roles={['participant']}><MyTeams user={user} /></Gate>} />
        <Route path="/notices" element={<Gate session={session} roles={['participant']}><Notices /></Gate>} />
        <Route path="/agenda" element={<Gate session={session} roles={['participant']}><Agenda /></Gate>} />
        <Route path="/statements/:id" element={<Gate session={session} roles={['participant', 'admin']}><Statement /></Gate>} />
        <Route path="/my-profile" element={<Gate session={session} roles={['participant', 'judge']}><MyProfile user={user} setUser={setUser} /></Gate>} />
        <Route path="/organizer-dashboard" element={<Gate session={session} roles={['organizer']}><OrganizerDashboard /></Gate>} />
        <Route path="/manage-events" element={<Gate session={session} roles={['organizer']}><ManageEvents /></Gate>} />
        <Route path="/manage-events/:code/entries" element={<Gate session={session} roles={['organizer']}><EventEntries /></Gate>} />
        <Route path="/manage-events/:code/allocation" element={<Gate session={session} roles={['organizer']}><Allocation /></Gate>} />
        <Route path="/manage-events/:code/attendance" element={<Gate session={session} roles={['organizer']}><Attendance /></Gate>} />
        <Route path="/admin-dashboard" element={<Gate session={session} roles={['admin']}><AdminDashboard /></Gate>} />
        <Route path="/users" element={<Gate session={session} roles={['admin']}><Users /></Gate>} />
        <Route path="/venues" element={<Gate session={session} roles={['admin']}><Venues /></Gate>} />
        <Route path="/finance" element={<Gate session={session} roles={['admin']}><Finance /></Gate>} />
        <Route path="/operations" element={<Gate session={session} roles={['admin']}><Operations /></Gate>} />
        <Route path="/judging" element={<Gate session={session} roles={['judge']}><Judging /></Gate>} />
        <Route path="*" element={<><PageHeading title="Page not found" /><Empty><Link to="/">Return to Home</Link></Empty></>} />
      </Routes>
    </main>
    <footer className="site-footer"><div><Brand /><span>All times shown in Pakistan Standard Time (PKT).</span></div></footer>
  </div>
}
