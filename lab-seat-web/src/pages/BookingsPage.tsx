import { useEffect } from 'react'
import { Link } from 'react-router-dom'
import { Armchair, CalendarDays, ChevronRight, Plus, RefreshCw, ScanLine, ShieldCheck } from 'lucide-react'
import { seatCheckInPath } from '../data/seatIdentity'
import { useLanguage } from '../i18n'
import { useLab } from '../store/LabContext'
import type { Booking } from '../types'
import { bookingStatus, dateLabel, floorLabel, isOpenBooking, timestampLabel } from './booking'
import './booking.css'

function BookingRecord({ booking }: { booking: Booking }) {
  const { language, t } = useLanguage()
  const status = bookingStatus(booking, t)
  return (
    <li>
      <Link to={`/bookings/${booking.id}`} className="booking-record">
        <div className="booking-record-icon"><Armchair aria-hidden="true" /></div>
        <div className="booking-record-seat">
          <strong>{booking.seatLabel}</strong>
          <span>{floorLabel(booking.floor, language)} · {t(`${booking.area} 区`, `Zone ${booking.area}`)}</span>
        </div>
        <div className="booking-record-time">
          <span>{dateLabel(booking.date, language)}</span>
          <strong>{booking.startTime}–{booking.endTime}</strong>
        </div>
        <span className={`booking-badge booking-badge--${status.tone}`}>{status.label}</span>
        <ChevronRight className="booking-record-chevron" aria-hidden="true" />
      </Link>
    </li>
  )
}

export function BookingsPage() {
  const { language, t } = useLanguage()
  const {
    bookings, user, penaltyReleaseCount, isBookingBanned, rules, bookingsLoading,
    bookingsError, refreshBookings, bookingRestrictionUntil,
  } = useLab()
  const mine = bookings.filter((booking) => booking.userId === user?.id)
  const current = mine.filter(isOpenBooking).sort((first, second) =>
    first.date.localeCompare(second.date) || first.startTime.localeCompare(second.startTime),
  )
  const history = mine.filter((booking) => !isOpenBooking(booking)).sort((first, second) =>
    (second.releasedAt ?? second.createdAt).localeCompare(first.releasedAt ?? first.createdAt),
  )

  useEffect(() => {
    void refreshBookings()
  }, [refreshBookings])

  return (
    <div className="booking-shell booking-list-shell">
      <header className="booking-header">
        <div>
          <h1>{t('我的预约', 'My bookings')}</h1>
          <p>{t('查看预约时间、座位和释放记录。', 'View upcoming bookings and your booking history.')}</p>
        </div>
        <div className="booking-header-actions">
          <Link className="booking-button booking-button--secondary" to={seatCheckInPath()}>
            <ScanLine aria-hidden="true" /> {t('现场签到', 'Check in')}
          </Link>
          <button
            className="booking-button booking-button--secondary"
            disabled={bookingsLoading}
            onClick={() => void refreshBookings()}
            type="button"
          >
            <RefreshCw aria-hidden="true" /> {bookingsLoading ? t('正在刷新…', 'Refreshing…') : t('刷新', 'Refresh')}
          </button>
          <Link className="booking-button booking-button--primary" to="/lab/book">
            <Plus aria-hidden="true" /> {t('新建预约', 'New booking')}
          </Link>
        </div>
      </header>

      <div className={`booking-account-strip ${isBookingBanned ? 'booking-account-strip--restricted' : ''}`}>
        <ShieldCheck aria-hidden="true" />
        <p>{t(`最近 ${rules.penaltyWindowDays} 天缺席`, `No-shows in the last ${rules.penaltyWindowDays} days`)} <strong>{penaltyReleaseCount}/{rules.penaltyReleasesPerWeek}{t(' 次', '')}</strong></p>
        {isBookingBanned && <p className="booking-account-restricted">{t('暂时无法新建预约', 'New bookings are paused')}{bookingRestrictionUntil && (
          <> · <time dateTime={bookingRestrictionUntil}>{timestampLabel(bookingRestrictionUntil, language)}</time></>
        )}</p>}
      </div>

      {bookingsError && <p className="booking-notice booking-notice--error" role="alert">{t(...bookingsError)}</p>}

      {bookingsLoading && mine.length === 0 ? (
        <div className="booking-panel booking-empty" role="status">
          <RefreshCw aria-hidden="true" />
          <p>{t('正在加载预约…', 'Loading bookings…')}</p>
        </div>
      ) : bookingsError && mine.length === 0 ? null : (
        <>
          <section className="booking-record-section" aria-labelledby="current-bookings-heading">
            <div className="booking-record-heading">
              <h2 id="current-bookings-heading">{t('当前预约', 'Current bookings')}</h2>
              <span>{t(`${current.length} 条`, String(current.length))}</span>
            </div>
            {current.length > 0 ? (
              <ul className="booking-record-list">
                {current.map((booking) => <BookingRecord key={booking.id} booking={booking} />)}
              </ul>
            ) : (
              <div className="booking-panel booking-empty">
                <CalendarDays aria-hidden="true" />
                <h3>{t('暂无有效预约', 'No current bookings')}</h3>
                <p>{t('选好时段和座位后，预约会显示在这里。', 'New bookings will appear here once you reserve a seat.')}</p>
                {!isBookingBanned && <Link className="booking-back" to="/lab/book">{t('去选座', 'Find a seat')} <ChevronRight aria-hidden="true" /></Link>}
              </div>
            )}
          </section>

          {history.length > 0 && (
            <section className="booking-record-section" aria-labelledby="past-bookings-heading">
              <div className="booking-record-heading">
                <h2 id="past-bookings-heading">{t('历史预约', 'Booking history')}</h2>
                <span>{t(`${history.length} 条`, String(history.length))}</span>
              </div>
              <ul className="booking-record-list">
                {history.map((booking) => <BookingRecord key={booking.id} booking={booking} />)}
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  )
}
