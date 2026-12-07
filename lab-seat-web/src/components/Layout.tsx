import { Armchair, CalendarDays, House, LogIn, LogOut, TicketCheck } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { Link, NavLink, Outlet, Navigate, useLocation, useNavigate, useNavigationType } from 'react-router-dom'
import { useLanguage } from '../i18n'
import { useLab } from '../store/LabContext'
import { LanguageToggle } from './LanguageToggle'

const links = [
  { to: '/lab', label: ['学习中心', 'Study Center'], icon: House },
  { to: '/lab/book', label: ['预约座位', 'Book a Seat'], icon: CalendarDays },
  { to: '/bookings', label: ['我的预约', 'My Bookings'], icon: TicketCheck },
] as const

export function LabSeatBrand() {
  const { t } = useLanguage()
  return (
    <Link className="lab-brand" to="/lab" aria-label={t('LabSeat 学习中心首页', 'LabSeat Study Center home')}>
      <span className="lab-brand-mark"><Armchair size={21} strokeWidth={1.8} aria-hidden="true" /></span>
      <span className="lab-brand-type">
        <strong>LabSeat</strong>
        <span>{t('学习中心座位预约', 'Study seat booking')}</span>
      </span>
    </Link>
  )
}

export function SessionPending() {
  const { t } = useLanguage()
  return (
    <div className="session-pending">
      <LabSeatBrand />
      <p role="status">{t('正在恢复登录会话…', 'Restoring your session…')}</p>
      <LanguageToggle />
    </div>
  )
}

export function Layout() {
  const { t } = useLanguage()
  const { user, logout, toast, sessionLoading } = useLab()
  const location = useLocation()
  const navigate = useNavigate()
  const navigationType = useNavigationType()
  const previousPath = useRef(location.pathname)

  useEffect(() => {
    if (previousPath.current !== location.pathname && navigationType !== 'POP' && !location.hash) {
      window.scrollTo({ top: 0 })
    }
    previousPath.current = location.pathname
  }, [location.pathname, location.hash, navigationType])

  if (!user && location.pathname !== '/lab' && location.pathname !== '/lab/book') {
    if (sessionLoading) return <SessionPending />
    const from = location.pathname + location.search + location.hash
    return <Navigate to="/login" replace state={{ from }} />
  }

  return (
    <div className="lab-shell">
      <a className="lab-skip" href="#lab-content">{t('跳至主要内容', 'Skip to main content')}</a>
      <header className="lab-header">
        <div className="lab-header-inner">
          <LabSeatBrand />

          <nav className="lab-nav" aria-label={t('主导航', 'Main navigation')}>
            {links.map(({ to, label, icon: Icon }) => (
              <NavLink key={to} to={to} end={to === '/lab'} className="lab-nav-link">
                <Icon size={16} strokeWidth={1.85} aria-hidden="true" />
                {t(label[0], label[1])}
              </NavLink>
            ))}
          </nav>

          <div className="lab-account">
            <LanguageToggle />
            {user ? (
              <>
                <div className="lab-account-id">
                  <strong>{user.name}</strong>
                  <small>{user.studentId}</small>
                </div>
                <button
                  className="lab-account-action"
                  type="button"
                  onClick={() => {
                    logout()
                    navigate('/lab', { replace: true })
                  }}
                >
                  <LogOut size={16} strokeWidth={1.8} aria-hidden="true" />
                  {t('退出', 'Sign out')}
                </button>
              </>
            ) : (
              <Link className="lab-account-action" to="/login">
                <LogIn size={16} strokeWidth={1.8} aria-hidden="true" />
                {t('登录', 'Sign in')}
              </Link>
            )}
          </div>
        </div>
      </header>

      <main className="lab-main" id="lab-content" tabIndex={-1}>
        <Outlet />
      </main>

      <footer className="lab-footer">
        <span>{t('LabSeat · 自习座位预约', 'LabSeat · Study seat booking')}</span>
        <span>{t('课程项目演示', 'Course project demo')}</span>
      </footer>

      {toast && user ? <div className="lab-toast" role="status">{t(...toast)}</div> : null}
    </div>
  )
}
