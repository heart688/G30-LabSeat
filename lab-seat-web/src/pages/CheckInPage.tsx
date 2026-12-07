import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowLeft, MapPin, ScanLine } from 'lucide-react'
import { seatCheckInPath } from '../data/seatIdentity'
import { useLanguage, type BilingualText } from '../i18n'
import { useLab } from '../store/LabContext'
import { dateLabel, floorLabel, isOpenBooking } from './booking'
import './booking.css'

export function CheckInPage() {
  const { language, t } = useLanguage()
  const { bookings, user, bookingsLoading, bookingsError, refreshBookings, updateBooking } = useLab()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const scanCode = params.get('code')?.trim().toUpperCase() ?? ''
  const [entry, setEntry] = useState(scanCode)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<BilingualText | null>(null)
  const matching = bookings.filter((booking) =>
    booking.userId === user?.id && isOpenBooking(booking) && booking.seatCode?.toUpperCase() === scanCode,
  )
  const eligible = matching.find((booking) => booking.actions?.checkIn || booking.actions?.return)
  const record = eligible ?? matching[0]
  const returning = eligible?.actions?.return

  useEffect(() => {
    void refreshBookings()
  }, [refreshBookings, scanCode])

  function findBooking(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    navigate(seatCheckInPath(entry.trim().toUpperCase()), { replace: true })
  }

  async function recordArrival() {
    if (!eligible || pending) return
    setPending(true)
    setError(null)
    try {
      const result = await updateBooking(eligible.id, { type: returning ? 'return' : 'check-in', seatCode: scanCode })
      if (result) setError(result)
      else navigate('/bookings/' + eligible.id, { replace: true })
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="booking-shell booking-check-in">
      <header className="booking-header">
        <div>
          <Link className="booking-back" to="/bookings"><ArrowLeft aria-hidden="true" /> {t('返回我的预约', 'Back to my bookings')}</Link>
          <h1>{t('现场签到', 'On-site check-in')}</h1>
          <p>{t('请使用预约座位上的链接或座位码。', 'Use the link or code at the seat you reserved.')}</p>
        </div>
      </header>
      <section className="booking-panel booking-check-in-card">
        {record && (
          <div className="booking-check-in-ticket">
            <MapPin aria-hidden="true" />
            <div>
              <h2>{record.seatLabel}</h2>
              <p>{floorLabel(record.floor, language)} · {dateLabel(record.date, language)} · {record.startTime}–{record.endTime}</p>
            </div>
          </div>
        )}
        {bookingsError && <p className="booking-notice booking-notice--error" role="alert">{t(...bookingsError)}</p>}
        {error && <p className="booking-notice booking-notice--error" role="alert">{t(...error)}</p>}
        {eligible ? (
          <>
            <p>{t('请核对座位和时段。提交座位码后，系统会等待现场设备上报。', 'Check the seat and time. After submission, the system waits for a device report.')}</p>
            <button type="button" className="booking-button booking-button--primary" disabled={pending || bookingsLoading} onClick={() => void recordArrival()}>
              <ScanLine aria-hidden="true" />
              {pending ? t('正在提交…', 'Submitting…') : returning ? t('确认回座', 'Confirm return') : t('提交签到', 'Submit check-in')}
            </button>
          </>
        ) : (
          <>
            {bookingsLoading && <p role="status">{t('正在核对预约…', 'Checking your bookings…')}</p>}
            {!bookingsLoading && !bookingsError && scanCode && (
              <p role="status">{record
                ? t('这条预约目前不能签到或回座，可在详情中查看状态。', 'This booking is currently ineligible for check-in or return. Open its details to see the status.')
                : t('未找到与这个座位码匹配的有效预约。', 'No current booking matches this seat code.')}</p>
            )}
            {record && <Link className="booking-back" to={'/bookings/' + record.id}>{t('查看预约详情', 'View booking details')}</Link>}
            <form className="booking-usage-form" onSubmit={findBooking}>
              <label className="lab-field">
                <span>{t('现场座位码', 'On-site seat code')}</span>
                <input value={entry} onChange={(event) => setEntry(event.target.value)} maxLength={80} autoCapitalize="characters" autoComplete="off" spellCheck={false} required />
              </label>
              <button type="submit" className="booking-button booking-button--secondary" disabled={!entry.trim()}>{t('查找我的预约', 'Find my booking')}</button>
            </form>
          </>
        )}
      </section>
    </div>
  )
}
