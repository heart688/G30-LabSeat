import { useState, type FormEvent } from 'react'
import { Link, Navigate, useLocation } from 'react-router-dom'
import { ArrowLeft, ArrowRight, MapPin } from 'lucide-react'
import { CampusPhoto } from '../components/CampusPhoto'
import { LanguageToggle } from '../components/LanguageToggle'
import { LabSeatBrand, SessionPending } from '../components/Layout'
import { useLanguage } from '../i18n'
import { siteName } from '../data/site'
import { useLab } from '../store/LabContext'

export function LoginPage() {
  const { t } = useLanguage()
  const { user, login, sessionLoading, operations } = useLab()
  const location = useLocation()
  const from = location.state?.from
  const destination = typeof from === 'string' && /^\/(lab|bookings)(?:[/?#]|$)/.test(from)
    ? from
    : '/lab'
  const [studentId, setStudentId] = useState('')
  const [name, setName] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<'missing' | 'connection' | null>(null)

  if (user) return <Navigate to={destination} replace />
  if (sessionLoading && !submitting) return <SessionPending />

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const trimmedId = studentId.trim()
    const trimmedName = name.trim()
    if (!trimmedId || !trimmedName) {
      setError('missing')
      return
    }

    setError(null)
    setSubmitting(true)
    try {
      await login(trimmedId, trimmedName)
    } catch {
      setError('connection')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="login-shell">
      <header className="login-top">
        <LabSeatBrand />
        <div className="login-top-actions">
          <Link className="home-text-link" to="/lab" aria-label={t('浏览学习中心', 'Browse the Study Center')}>
            <ArrowLeft size={16} aria-hidden="true" /> {t('首页', 'Home')}
          </Link>
          <LanguageToggle />
        </div>
      </header>

      <main className="login-main">
        <div className="login-panel">
          <figure className="login-visual">
            <CampusPhoto />
            <figcaption>
              <span><MapPin size={15} aria-hidden="true" /> {operations?.layoutSource === 'custom' ? t('场地预约', 'Venue booking') : t('演示场地 · 合成座位', 'Demo venue · Synthetic seats')}</span>
              <strong>{t(siteName.zh, siteName.en)}</strong>
            </figcaption>
          </figure>

          <div className="login-body">
            <h1>{t('登录 LabSeat', 'Sign in to LabSeat')}</h1>
            <p>{t('输入学号和姓名，即可预约自习座位。', 'Enter your student ID and name to book a study seat.')}</p>
            <form className="login-form" onSubmit={submit}>
              <label className="lab-field">
                <span>{t('学号', 'Student ID')}</span>
                <input
                  autoComplete="username"
                  placeholder={t('请输入学号', 'Enter your student ID')}
                  value={studentId}
                  onChange={(event) => setStudentId(event.target.value)}
                  required
                />
              </label>
              <label className="lab-field">
                <span>{t('姓名', 'Name')}</span>
                <input
                  autoComplete="name"
                  placeholder={t('请输入姓名', 'Enter your name')}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  required
                />
              </label>
              {error ? (
                <p className="lab-form-error" role="alert">
                  {error === 'missing'
                    ? t('请输入学号和姓名。', 'Enter your student ID and name.')
                    : t('登录失败，请检查网络连接后重试。', 'Unable to sign in. Check your connection and try again.')}
                </p>
              ) : null}
              <button className="lab-primary login-submit" type="submit" disabled={submitting}>
                {submitting ? t('登录中…', 'Signing in…') : t('登录', 'Sign in')} <ArrowRight size={17} aria-hidden="true" />
              </button>
            </form>
            <p className="login-demo-note">{t('课程项目演示，无需密码。', 'Course project demo. No password required.')}</p>
          </div>
        </div>
      </main>
    </div>
  )
}
