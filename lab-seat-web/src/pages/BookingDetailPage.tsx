import { useEffect, useState, type FormEvent } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import {
  ArrowLeft, Armchair, CalendarDays, ChevronDown, Clock3, LogOut, MapPin, ScanLine, RefreshCw, ShieldCheck,
} from 'lucide-react'
import { api, type BookingUpdate } from '../api/client'
import { SeatObservation } from '../components/SeatObservation'
import { GUIDE_BANDS, isSeatInGuideBand } from '../data/floorGuide'
import { seatCheckInPath } from '../data/seatIdentity'
import { useLanguage, type BilingualText } from '../i18n'
import { siteName } from '../data/site'
import { useLab } from '../store/LabContext'
import type { Booking, Seat } from '../types'
import { bookingStatus, dateLabel, floorLabel, isOpenBooking, timestampLabel } from './booking'
import './booking.css'

export function BookingDetailPage() {
  const { t } = useLanguage()
  const { id } = useParams()
  const [params] = useSearchParams()
  const [signalRevision, setSignalRevision] = useState(0)
  const { bookings, user, bookingsLoading, bookingsError, refreshBookings, operations } = useLab()
  const booking = bookings.find((item) => item.id === id && item.userId === user?.id)
  const followUsage = Boolean(booking && (isOpenBooking(booking) || booking.review?.status === 'pending'))

  useEffect(() => {
    void refreshBookings()
  }, [id, refreshBookings])

  useEffect(() => {
    if (!followUsage) return
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refreshBookings()
    }, 10_000)
    return () => window.clearInterval(interval)
  }, [followUsage, refreshBookings])

  return (
    <div className="booking-shell booking-detail-shell">
      <header className="booking-header">
        <div>
          <Link to="/bookings" className="booking-back"><ArrowLeft aria-hidden="true" /> {t('返回我的预约', 'Back to my bookings')}</Link>
          <h1>{t('预约详情', 'Booking details')}</h1>
        </div>
        <button
          type="button"
          className="booking-button booking-button--secondary"
          disabled={bookingsLoading}
          onClick={() => {
            setSignalRevision((revision) => revision + 1)
            void refreshBookings()
          }}
        ><RefreshCw aria-hidden="true" /> {bookingsLoading ? t('正在刷新…', 'Refreshing…') : t('刷新状态', 'Refresh status')}</button>
      </header>

      {operations?.replayEnabled && <p className="booking-notice">{t('课程回放环境 · 设备信号来自回放。', 'Class replay environment · Device signals come from replay.')}</p>}
      {bookingsError && <p className="booking-notice booking-notice--error" role="alert">{t(...bookingsError)}</p>}
      {booking ? <BookingDetails key={booking.id} booking={booking} initialCode={params.get('code') ?? ''} signalRevision={signalRevision} /> : (
        <div className="booking-panel booking-empty" role="status">
          <CalendarDays aria-hidden="true" />
          <h2>{bookingsLoading ? t('正在加载预约…', 'Loading booking…') : bookingsError ? t('暂时无法查看预约', 'Booking unavailable') : t('未找到这条预约', 'Booking not found')}</h2>
          {!bookingsLoading && <Link className="booking-back" to="/bookings">{t('查看我的预约', 'View my bookings')}</Link>}
        </div>
      )}
    </div>
  )
}

function BookingSeatSignal({ booking, revision }: { booking: Booking; revision: number }) {
  const { operations } = useLab()
  const [seat, setSeat] = useState<Pick<Seat, 'observationState' | 'monitoringState' | 'observedAt' | 'holdReason'>>()
  const track = isOpenBooking(booking) || booking.clearanceRequired === true
  const { attendanceStatus, seatId, status } = booking
  useEffect(() => {
    let mounted = true
    let requestNumber = 0
    async function readSignal() {
      const id = ++requestNumber
      try {
        const reading = await api.seatAvailability(seatId)
        if (mounted && id === requestNumber) setSeat(reading)
      } catch {
        if (mounted && id === requestNumber) setSeat(undefined)
      }
    }
    void readSignal()
    const timer = track ? window.setInterval(() => {
      if (document.visibilityState === 'visible') void readSignal()
    }, 10_000) : undefined
    return () => {
      mounted = false
      window.clearInterval(timer)
    }
  }, [attendanceStatus, revision, seatId, status, track])
  return <SeatObservation seat={seat} configured={operations?.monitoringEnabled} />
}

function BookingDetails({ booking, initialCode, signalRevision }: { booking: Booking; initialCode: string; signalRevision: number }) {
  const { language, t } = useLanguage()
  const {
    cancelBooking, updateBooking, simulateRelease, operations, bookingsLoading,
    penaltyReleaseCount, rules, bookingRestrictionUntil,
  } = useLab()
  const [confirming, setConfirming] = useState(false)
  const [pending, setPending] = useState(false)
  const [actionError, setActionError] = useState<BilingualText | null>(null)
  const [seatCode, setSeatCode] = useState(initialCode)
  const [reviewOpen, setReviewOpen] = useState(false)
  const [reviewMessage, setReviewMessage] = useState('')
  const status = bookingStatus(booking, t)
  const actions = booking.actions
  const active = booking.status === 'active'
  const band = operations?.layoutSource !== 'custom' && booking.seatName
    ? GUIDE_BANDS[booking.floor].find((entry) => isSeatInGuideBand({ spaceName: booking.seatName ?? '' }, entry))
    : undefined
  const guide = new URLSearchParams({ floor: booking.floor, view: 'guide', locate: booking.seatId })
  if (band) guide.set('band', band.id)
  const codeAction = actions?.return ? 'return' : actions?.checkIn ? 'check-in' : undefined

  async function runAction(action: () => Promise<BilingualText | null>) {
    if (pending) return false
    setPending(true)
    setActionError(null)
    try {
      const error = await action()
      if (error) setActionError(error)
      return !error
    } finally {
      setPending(false)
    }
  }

  async function submitCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const code = seatCode.trim().toUpperCase()
    if (!codeAction || !code) return
    if (await runAction(() => updateBooking(booking.id, { type: codeAction, seatCode: code }))) {
      setSeatCode('')
    }
  }

  async function submitReview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const message = reviewMessage.trim()
    const update: BookingUpdate = { type: 'review', ...(message ? { message } : {}) }
    if (await runAction(() => updateBooking(booking.id, update))) {
      setReviewOpen(false)
      setReviewMessage('')
    }
  }

  return (
    <div className="booking-detail-grid">
      <section className="booking-panel booking-detail-card" aria-label={t('座位与预约状态', 'Seat and booking status')}>
        <div className="booking-detail-seat">
          <div className="booking-detail-seat-icon"><Armchair aria-hidden="true" /></div>
          <div>
            <p>{t('预约座位', 'Reserved seat')}</p>
            <h2>{booking.seatLabel}</h2>
          </div>
          <span className={'booking-badge booking-badge--' + status.tone}>{status.label}</span>
        </div>

        <dl className="booking-detail-facts">
          <div>
            <dt><MapPin aria-hidden="true" /> {t('位置', 'Location')}</dt>
            <dd>{t(siteName.zh, siteName.en)} · {floorLabel(booking.floor, language)} · {t(booking.area + ' 区', 'Zone ' + booking.area)}</dd>
          </div>
          <div>
            <dt><CalendarDays aria-hidden="true" /> {t('日期', 'Date')}</dt>
            <dd>{dateLabel(booking.date, language)}</dd>
          </div>
          <div>
            <dt><Clock3 aria-hidden="true" /> {t('时段', 'Time')}</dt>
            <dd>{booking.startTime}–{booking.endTime} <span>{t('北京时间', 'Beijing time')}</span></dd>
          </div>
        </dl>

        <div className="booking-detail-status" aria-live="polite">
          <p>{status.description}</p>
          {booking.checkedInAt && <p>{t('提交签到', 'Check-in submitted')} <time dateTime={booking.checkedInAt}>{timestampLabel(booking.checkedInAt, language)}</time></p>}
          {booking.attendanceVerifiedAt && <p>{t('在座信号核验', 'Presence signal verified')} <time dateTime={booking.attendanceVerifiedAt}>{timestampLabel(booking.attendanceVerifiedAt, language)}</time></p>}
          {booking.awaySince && <p>{t('暂离登记', 'Away since')} <time dateTime={booking.awaySince}>{timestampLabel(booking.awaySince, language)}</time></p>}
          {booking.releasedAt && <p>{t('结束时间', 'Ended')} <time dateTime={booking.releasedAt}>{timestampLabel(booking.releasedAt, language)}</time></p>}
        </div>

        <Link className="booking-button booking-button--secondary" to={'/lab/book?' + guide}>
          <MapPin aria-hidden="true" /> {t('在楼层导览中定位', 'Locate on floor guide')}
        </Link>

        {actionError && !reviewOpen && <p className="booking-notice booking-notice--error" role="alert">{t(...actionError)}</p>}
        {booking.clearanceRequired && (
          <p className="booking-notice" role="status">{t('座位现场有人员或物品待清理，暂缓签到。请联系现场工作人员。', 'This seat needs to be cleared before check-in. Ask on-site staff for help.')}</p>
        )}

        {codeAction && (
          <form className="booking-usage-form" onSubmit={(event) => void submitCode(event)}>
            <div>
              <h3>{codeAction === 'return' ? t('回座', 'Return to your seat') : t('现场签到', 'Check in at your seat')}</h3>
              <p>{t('扫描预约座位上的签到链接，或输入座位贴纸上的座位码。提交后由系统核验现场信号。', 'Scan the link at your booked seat or enter the code printed there. The system verifies the device signal after submission.')}</p>
            </div>
            <label className="lab-field">
              <span>{t('现场座位码', 'On-site seat code')}</span>
              <input value={seatCode} onChange={(event) => setSeatCode(event.target.value)} autoCapitalize="characters" autoComplete="off" spellCheck={false} maxLength={80} required />
            </label>
            <button className="booking-button booking-button--primary" disabled={pending || !seatCode.trim()} type="submit">
              <ScanLine aria-hidden="true" />
              {pending ? t('正在提交…', 'Submitting…') : codeAction === 'return' ? t('确认回座', 'Confirm return') : t('提交签到', 'Submit check-in')}
            </button>
          </form>
        )}

        {actions?.leave && (
          <div className="booking-usage-form">
            <div>
              <h3>{t('短暂离开', 'Step away')}</h3>
              <p>{t('离开前登记暂离。回来时在同一座位提交回座。', 'Record a temporary absence before leaving. Confirm your return at the same seat.')}</p>
            </div>
            <button className="booking-button booking-button--secondary" type="button" disabled={pending} onClick={() => void runAction(() => updateBooking(booking.id, { type: 'leave' }))}>
              <LogOut aria-hidden="true" /> {t('登记暂离', 'Mark as away')}
            </button>
          </div>
        )}

        {actions?.cancel && (confirming ? (
          <div className="booking-cancel-confirm">
            <p>{active ? t('确认提前结束这次预约？现场有人员或物品时，座位会继续保留。', 'End this booking early? The seat will stay on hold if a person or items remain.') : t('确认取消这次预约？', 'Cancel this booking?')}</p>
            <div className="booking-header-actions">
              <button type="button" className="booking-button booking-button--secondary" disabled={pending} onClick={() => setConfirming(false)}>{t('保留预约', 'Keep booking')}</button>
              <button
                type="button"
                className="booking-button booking-button--danger"
                disabled={pending}
                onClick={() => void runAction(() => cancelBooking(booking.id)).then((saved) => {
                  if (saved) setConfirming(false)
                })}
              >{pending ? t('正在处理…', 'Updating…') : active ? t('确认提前结束', 'Confirm early end') : t('确认取消', 'Confirm cancellation')}</button>
            </div>
          </div>
        ) : (
          <button type="button" className="booking-button booking-button--danger-outline" disabled={pending} onClick={() => setConfirming(true)}>
            {active ? t('提前结束', 'End early') : t('取消预约', 'Cancel booking')}
          </button>
        ))}
      </section>

      <aside className="booking-detail-aside" aria-label={t('现场信号、缺席与复核', 'Seat signal, no-shows and review')}>
        <BookingSeatSignal booking={booking} revision={signalRevision} />
        <section className="booking-panel booking-rule-panel">
          <div className="booking-panel-heading">
            <div className="booking-heading-icon"><ShieldCheck aria-hidden="true" /></div>
            <div>
              <h2>{t('缺席与复核', 'No-shows and review')}</h2>
              <p>{t('最近 ' + rules.penaltyWindowDays + ' 天 ' + penaltyReleaseCount + '/' + rules.penaltyReleasesPerWeek + ' 次', penaltyReleaseCount + '/' + rules.penaltyReleasesPerWeek + ' in the last ' + rules.penaltyWindowDays + ' days')}</p>
            </div>
          </div>
          {booking.penaltyApplied === true && <p className="booking-review-status">{t('本次已计入缺席记录。', 'This booking counts as a no-show.')}</p>}
          {booking.penaltyApplied === false && !isOpenBooking(booking) && <p className="booking-review-status">{t('本次未计入缺席。', 'This booking did not count as a no-show.')}</p>}
          {bookingRestrictionUntil && <p>{t('新预约限制至', 'New bookings paused until')} <time dateTime={bookingRestrictionUntil}>{timestampLabel(bookingRestrictionUntil, language)}</time></p>}
          {booking.review && (
            <div className="booking-review-status" role="status">
              <strong>{booking.review.status === 'pending'
                ? booking.review.kind === 'attendance_conflict'
                  ? t('到场信号待复核', 'Attendance signal under review')
                  : t('缺席复核处理中', 'No-show review pending')
                : booking.review.status === 'upheld'
                  ? t('复核后维持记录', 'Record upheld after review')
                  : t('复核后撤销记录', 'Record overturned after review')}</strong>
              <p>{t('提交时间', 'Requested')} <time dateTime={booking.review.requestedAt}>{timestampLabel(booking.review.requestedAt, language)}</time></p>
              {booking.review.resolvedAt && <p>{t('处理时间', 'Resolved')} <time dateTime={booking.review.resolvedAt}>{timestampLabel(booking.review.resolvedAt, language)}</time></p>}
              {booking.review.note && <p>{booking.review.note}</p>}
            </div>
          )}
          {actions?.review && (reviewOpen ? (
            <form className="booking-usage-form booking-review-form" onSubmit={(event) => void submitReview(event)}>
              {actionError && <p className="booking-notice booking-notice--error" role="alert">{t(...actionError)}</p>}
              <label className="lab-field">
                <span>{t('复核说明（选填）', 'Review message (optional)')}</span>
                <textarea value={reviewMessage} onChange={(event) => setReviewMessage(event.target.value)} maxLength={500} rows={3} />
              </label>
              <div className="booking-header-actions">
                <button type="submit" className="booking-button booking-button--primary" disabled={pending}>{t('提交复核申请', 'Submit review request')}</button>
                <button type="button" className="booking-button booking-button--secondary" disabled={pending} onClick={() => setReviewOpen(false)}>{t('取消', 'Cancel')}</button>
              </div>
            </form>
          ) : <button type="button" className="booking-button booking-button--secondary" disabled={pending} onClick={() => setReviewOpen(true)}>{t('申请复核', 'Request a review')}</button>)}
          <p>{t(
            `预约开始后持续可靠地检测到无人无物达 ${rules.graceMinutes} 分钟且没有签到，才计一次缺席。`,
            `A no-show is recorded only if a reliable device detects neither a person nor items for ${rules.graceMinutes} minutes after the start and no check-in was submitted.`,
          )}</p>
          <p>{t(
            `已核实到场后持续无人 ${rules.emptyReleaseMinutes} 分钟可释放，但不记缺席。失联或信号未知会中断计时。`,
            `After verified arrival, ${rules.emptyReleaseMinutes} minutes without a person can release the seat without a no-show. An offline or unclear signal interrupts the timer.`,
          )}</p>
        </section>

        {operations?.demoEnabled && isOpenBooking(booking) && (
          <details className="booking-panel booking-demo">
            <summary>{t('课程演示 · 模拟操作', 'Class demo · Simulation tools')} <ChevronDown aria-hidden="true" /></summary>
            <div>
              <p>{t('仅用于本地课堂演示。模拟释放不计入真实缺席。', 'For the local class demo. Simulated releases do not add a formal no-show.')}</p>
              {booking.seatCode && <Link className="booking-button booking-button--secondary" to={seatCheckInPath(booking.seatCode)}>{t('打开演示座位签到链接', 'Open the demo seat check-in link')}</Link>}
              <button type="button" className="booking-button booking-button--secondary" disabled={pending || bookingsLoading} onClick={() => void runAction(() => simulateRelease(booking.id, 'late'))}>{t('模拟签到超时', 'Simulate check-in expiry')}</button>
              <button type="button" className="booking-button booking-button--secondary" disabled={pending || bookingsLoading} onClick={() => void runAction(() => simulateRelease(booking.id, 'empty'))}>{t('模拟空置释放', 'Simulate a vacancy release')}</button>
            </div>
          </details>
        )}
      </aside>
    </div>
  )
}
