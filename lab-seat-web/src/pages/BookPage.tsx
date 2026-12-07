import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowLeft, ArrowRight, Armchair, CalendarDays, ChevronDown, Clock3, Map, MapPin, RefreshCw, ShieldAlert } from 'lucide-react'
import { bookingErrorMessage, seatLoadError } from '../api/bookingErrors'
import { api } from '../api/client'
import { FloorPlanMap } from '../components/FloorPlanMap'
import { SeatObservation } from '../components/SeatObservation'
import { findGuideBand, isSeatInGuideBand, parseFacilityFilter, type FacilityFilter } from '../data/floorGuide'
import { useLanguage, type BilingualText } from '../i18n'
import { useLab } from '../store/LabContext'
import type { FloorId, Seat } from '../types'
import {
  campusDateISO, campusTimeHM, dateAfterDays, dateLabel, durationMinutes, floorLabel,
  isOpenBooking, QUICK_TIMES,
} from './booking'
import './booking.css'

type Slot = { date: string; startTime: string; endTime: string }
type SeatLookupResult = { key: string; seats: Seat[]; error: null } | { key: string; seats: null; error: BilingualText }
const FLOORS: FloorId[] = ['4F', '5F']
const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/
const EMPTY_SEATS: Seat[] = []

function useSeatLookup(key: string | null, floor: FloorId, area: string, slot?: Slot, poll = false) {
  const [result, setResult] = useState<SeatLookupResult | null>(null)
  const date = slot?.date
  const startTime = slot?.startTime
  const endTime = slot?.endTime

  useEffect(() => {
    if (!key) return
    const resultKey = key
    const requestedSlot = date && startTime && endTime ? { date, startTime, endTime } : undefined
    let current: AbortController | undefined
    function readSeats() {
      current?.abort()
      const controller = new AbortController()
      current = controller
      void api.seats(floor, area, requestedSlot, controller.signal).then(({ seats }) => {
        if (!controller.signal.aborted) setResult({ key: resultKey, seats, error: null })
      }).catch((error) => {
        if (!controller.signal.aborted) {
          setResult({ key: resultKey, seats: null, error: bookingErrorMessage(error, seatLoadError) })
        }
      })
    }
    readSeats()
    const timer = poll ? window.setInterval(() => {
      if (document.visibilityState === 'visible') readSeats()
    }, 10_000) : undefined
    return () => {
      current?.abort()
      window.clearInterval(timer)
    }
  }, [area, date, endTime, floor, key, poll, startTime])

  return result?.key === key ? result : null
}

export function BookPage() {
  const { language, t } = useLanguage()
  const {
    bookings, user, createBooking, isBookingBanned, penaltyReleaseCount, rules, refreshBookings, sessionLoading, operations,
  } = useLab()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const pendingParams = useRef<{ current: URLSearchParams; next: URLSearchParams } | null>(null)
  const [now, setNow] = useState(() => new Date())
  const [layoutRefresh, setLayoutRefresh] = useState(0)
  const [seatRefresh, setSeatRefresh] = useState(0)
  const [selection, setSelection] = useState<{ key: string; id: string } | null>()
  const [showObservations, setShowObservations] = useState(false)
  const [inspectionId, setInspectionId] = useState<string>()
  const [editingTime, setEditingTime] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [submissionError, setSubmissionError] = useState<BilingualText | null>(null)
  const mapPanel = useRef<HTMLElement>(null)
  const mapHeading = useRef<HTMLHeadingElement>(null)
  const timePanelRef = useRef<HTMLElement>(null)
  const timeHeading = useRef<HTMLHeadingElement>(null)
  const timeToggle = useRef<HTMLButtonElement>(null)
  const focusMapAfterNavigation = useRef(false)

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 15_000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    void refreshBookings()
  }, [refreshBookings])

  const today = campusDateISO(now)
  const lastDate = dateAfterDays(today, 7)
  const currentTime = campusTimeHM(now)
  const rawDate = params.get('date')
  const date = rawDate === '' || (rawDate && DATE_PATTERN.test(rawDate)) ? rawDate : today
  const rawStartTime = params.get('startTime') ?? ''
  const rawEndTime = params.get('endTime') ?? ''
  const startTime = TIME_PATTERN.test(rawStartTime) ? rawStartTime : ''
  const endTime = TIME_PATTERN.test(rawEndTime) ? rawEndTime : ''
  const floor = params.get('floor') === '5F' ? '5F' : '4F'
  const customLayout = operations?.layoutSource === 'custom'
  const band = customLayout ? undefined : findGuideBand(floor, params.get('band'))
  const facility = parseFacilityFilter(params.get('facility'))

  const duration = startTime && endTime ? durationMinutes(startTime, endTime) : 0
  const dateExists = date && !Number.isNaN(Date.parse(date)) && dateAfterDays(date, 0) === date
  let invalidTime = ''
  if (date && (!dateExists || date < today || date > lastDate)) {
    invalidTime = t('请选择今天起七天内的日期。', 'Choose a date up to 7 days from today.')
  } else if (date === today && startTime && startTime < currentTime) {
    invalidTime = t('开始时间已过，请重新选择。', 'The start time has passed. Choose a new time.')
  } else if (startTime && endTime && duration <= 0) {
    invalidTime = t('结束时间须晚于开始时间。', 'End time must be after start time.')
  } else if (duration > rules.maxDurationMinutes) {
    invalidTime = t(`单次预约最长 ${rules.maxDurationMinutes} 分钟。`, `A booking can last up to ${rules.maxDurationMinutes} minutes.`)
  }
  const slot = useMemo(() => (
    date && startTime && endTime && !invalidTime ? { date, startTime, endTime } : undefined
  ), [date, endTime, invalidTime, startTime])

  const layout = useSeatLookup(`${floor}/${layoutRefresh}`, floor, 'ALL', undefined, showObservations && !slot)
  const geometry = layout?.seats ?? EMPTY_SEATS
  const regions = useMemo(() => [...new Set(geometry.map((seat) => seat.area))].sort(), [geometry])
  const rawArea = params.get('area')
  const area = !band && rawArea && regions.includes(rawArea) ? rawArea : 'ALL'
  const view = params.get('view')
  const entireFloor = !rawArea || rawArea === 'ALL' || (layout?.seats && area === 'ALL')
  const guideOpen = view === 'guide' || (view !== 'seats' && Boolean(entireFloor) && !band)
  const overview = guideOpen && !band && area === 'ALL'
  const observationMode = showObservations && !guideOpen
  const preview = useMemo(() => {
    if (band) return geometry.filter((seat) => isSeatInGuideBand(seat, band))
    return area === 'ALL' ? geometry : geometry.filter((seat) => seat.area === area)
  }, [area, band, geometry])

  const windowKey = slot && layout?.seats ? `${floor}/${area}/${slot.date}/${slot.startTime}/${slot.endTime}/${seatRefresh}` : null
  const availability = useSeatLookup(windowKey, floor, area, slot, !guideOpen)
  const availableFloorSeats = availability?.seats ?? null
  const windowSeats = useMemo(() => (
    band && availableFloorSeats ? availableFloorSeats.filter((seat) => isSeatInGuideBand(seat, band)) : availableFloorSeats
  ), [availableFloorSeats, band])
  const freeCount = windowSeats?.filter((seat) => seat.status === 'free').length ?? 0
  const mine = useMemo(() => bookings.filter((item) => item.userId === user?.id), [bookings, user?.id])
  const myBookingCount = mine.filter((item) => item.date === date && isOpenBooking(item)).length

  const mineSeatIds = useMemo(() => {
    if (!windowSeats || !slot) return new Set<string>()
    const mineForSlot = new Set(mine.filter((item) =>
      item.floor === floor && item.date === slot.date && isOpenBooking(item) &&
      item.startTime < slot.endTime && slot.startTime < item.endTime,
    ).map((item) => item.id))
    return new Set(windowSeats.filter((seat) =>
      (seat.status === 'booked' || seat.status === 'in_use') && seat.bookingId && mineForSlot.has(seat.bookingId),
    ).map((seat) => seat.id))
  }, [floor, mine, slot, windowSeats])
  const requestedSeat = selection === undefined ? params.get('seat') : null
  const selectedId = selection?.key === windowKey ? selection.id : requestedSeat
  const selected = windowSeats?.find((seat) => seat.id === selectedId && seat.status === 'free')
  const visibleOnMap = windowSeats ?? preview
  const guideSeats = customLayout ? geometry : visibleOnMap
  const inspected = visibleOnMap.find((seat) => seat.id === (inspectionId ?? selectedId))
  const locatedSeat = params.get('locate')
  const atLimit = myBookingCount >= rules.maxBookingsPerDay
  const canSelect = Boolean(windowSeats) && !isBookingBanned && !atLimit && !submitting
  const mapLoading = !layout || Boolean(windowKey && !availability)
  const lookupError = layout?.error ?? availability?.error

  useEffect(() => {
    if (!focusMapAfterNavigation.current) return
    focusMapAfterNavigation.current = false
    const visibleStart = guideOpen ? mapPanel.current : timePanelRef.current
    visibleStart?.scrollIntoView({ block: 'start' })
    mapHeading.current?.focus({ preventScroll: true })
  }, [area, band, floor, guideOpen])

  function changeParams(changes: Record<string, string | null>, replace = true) {
    const latest = pendingParams.current?.current === params ? pendingParams.current.next : params
    const next = new URLSearchParams(latest)
    for (const [name, value] of Object.entries(changes)) {
      if (value === null) next.delete(name)
      else next.set(name, value)
    }
    const defaults = { floor: '4F', area: 'ALL', date: today, startTime: '', endTime: '' }
    const bookingQueryChanged = Object.entries(defaults).some(([name, fallback]) =>
      (latest.get(name) ?? fallback) !== (next.get(name) ?? fallback),
    )
    if (bookingQueryChanged || latest.get('band') !== next.get('band')) {
      next.delete('seat')
      setSubmissionError(null)
      setSelection(null)
    }
    if (bookingQueryChanged) setSeatRefresh((revision) => revision + 1)
    if (next.toString() === latest.toString()) return
    pendingParams.current = { current: params, next }
    setParams(next, { replace })
  }

  function changeFloor(nextFloor: FloorId, nextFacility?: FacilityFilter) {
    const latestFloor = pendingParams.current?.current === params ? pendingParams.current.next.get('floor') : floor
    if ((latestFloor ?? '4F') === nextFloor) return
    changeParams({ floor: nextFloor, area: null, band: null, view: 'guide', facility: nextFacility ?? null })
  }

  function changeGuide(open: boolean, nextFacility?: FacilityFilter) {
    changeParams({ view: open ? 'guide' : 'seats', facility: nextFacility ?? null })
  }

  function openOverview() {
    focusMapAfterNavigation.current = true
    changeParams({ area: null, band: null, view: 'guide', facility: null }, false)
  }

  function refreshMap() {
    if (layout?.error) setLayoutRefresh((value) => value + 1)
    setSeatRefresh((value) => value + 1)
    setSelection(null)
    setSubmissionError(null)
    void refreshBookings()
  }

  async function confirmBooking() {
    if (!slot || !selected || submitting) return
    if (!user) {
      const next = new URLSearchParams({ floor, area, ...slot, seat: selected.id, view: 'seats' })
      if (band) next.set('band', band.id)
      navigate('/login', { state: { from: `/lab/book?${next}` } })
      return
    }
    setSubmitting(true)
    setSubmissionError(null)
    try {
      const result = await createBooking(selected.id, slot.startTime, slot.endTime, slot.date)
      if ('error' in result) {
        setSubmissionError(result.error)
        if (result.seatConflict) {
          setSelection(null)
          setSeatRefresh((value) => value + 1)
        }
        return
      }
      navigate(`/bookings/${result.booking.id}`)
    } finally {
      setSubmitting(false)
    }
  }

  const mapStatus = overview ? customLayout ? t('选择分区查看座位', 'Select a zone to see its seats') : t('点击编号区间查看座位', 'Select a numbered area to see its seats')
    : observationMode ? t('查看此刻的设备上报，预约余座仍按所选时段计算。', 'Current device reports are separate from availability for your booking time.')
    : lookupError ? t('座位状态加载失败', 'Seat status unavailable')
      : !layout ? t('正在加载楼层布局…', 'Loading floor layout…')
        : !slot ? t('布局预览', 'Layout preview')
          : !windowSeats ? t('正在查询时段…', 'Checking availability…')
            : t(`所选时段 · ${freeCount} 个可预约`, `Selected time · ${freeCount} ${freeCount === 1 ? 'seat' : 'seats'} available`)
  const timeRange = slot ? `${slot.startTime}–${slot.endTime}` : null
  const selectedPlace = selected && `${floorLabel(floor, language)} · ${band
    ? t(`${band.label} 区`, `Seats ${band.label}`)
    : t(`${selected.area} 区`, `Zone ${selected.area}`)}`
  const mobileActions = !observationMode && Boolean(selected || submissionError)

  function toggleTimeEditor() {
    if (!editingTime) {
      timePanelRef.current?.scrollIntoView({ block: 'nearest' })
      timeHeading.current?.focus({ preventScroll: true })
    }
    setEditingTime(!editingTime)
  }

  const timePanel = (
    <section key="time" ref={timePanelRef} className="booking-panel booking-time-panel" aria-labelledby="booking-time-heading">
      <div className="booking-time-top">
        <div className="booking-heading-icon"><CalendarDays aria-hidden="true" /></div>
        <div className="booking-time-headline">
          <h2 id="booking-time-heading" ref={timeHeading} tabIndex={-1}>{t('预约时段', 'Booking time')}</h2>
          <p>
            {slot ? <><span>{dateLabel(slot.date, language)}</span><strong>{timeRange}</strong></> : t('选好时间后可查看余座', 'Set a time to see availability')}
          </p>
        </div>
        <button
          type="button"
          className="booking-button booking-button--secondary booking-time-toggle"
          ref={timeToggle}
          aria-expanded={editingTime}
          aria-controls="booking-time-editor"
          disabled={submitting}
          onClick={toggleTimeEditor}
        >
          {editingTime ? t('收起', 'Collapse') : slot ? t('更改时段', 'Change time') : t('选择时段', 'Choose a time')}
          <ChevronDown aria-hidden="true" />
        </button>
      </div>
      <div className="booking-time-editor" id="booking-time-editor" hidden={!editingTime}>
        <fieldset className="booking-time-inputs" disabled={submitting}>
          <label>
            <span>{t('日期', 'Date')}</span>
            <input type="date" min={today} max={lastDate} value={date} onChange={(event) => changeParams({ date: event.target.value })} />
          </label>
          <label>
            <span>{t('开始', 'Start time')}</span>
            <input type="time" value={startTime} onChange={(event) => changeParams({ startTime: event.target.value })} />
          </label>
          <label>
            <span>{t('结束', 'End time')}</span>
            <input type="time" value={endTime} onChange={(event) => changeParams({ endTime: event.target.value })} />
          </label>
        </fieldset>
        <div className="booking-quick-times" role="group" aria-label={t('快捷时段', 'Quick time slots')}>
          {QUICK_TIMES.filter((time) => date !== today || time.startTime >= currentTime).map((time) => (
            <button
              key={time.startTime}
              type="button"
              className="booking-chip booking-chip--time"
              aria-pressed={startTime === time.startTime && endTime === time.endTime}
              disabled={submitting}
              onClick={() => {
                changeParams(time)
                setEditingTime(false)
                timeToggle.current?.focus({ preventScroll: true })
              }}
            >
              {time.startTime}–{time.endTime}
            </button>
          ))}
        </div>
        <p className="booking-time-guidance">{t('北京时间 · 可提前 7 天预约', 'Beijing time · Book up to 7 days ahead')}</p>
      </div>
      {invalidTime && <p className="booking-inline-error" role="alert">{invalidTime}</p>}
    </section>
  )

  return (
    <div className="booking-shell booking-flow" data-mobile-action={mobileActions || undefined}>
      <header className="booking-header">
        <div>
          <Link className="booking-back" to="/lab"><ArrowLeft aria-hidden="true" /> {t('返回学习中心', 'Back to Learning Center')}</Link>
          <h1>{t('预约座位', 'Book a seat')}</h1>
          {overview && <p>{t('在楼层导览中选择区域，再选时段和座位。', 'Pick an area on the floor guide, then choose a time and seat.')}</p>}
        </div>
        <Link className="booking-button booking-button--secondary" to="/bookings">
          {t('我的预约', 'My bookings')} <ArrowRight aria-hidden="true" />
        </Link>
      </header>

      {!customLayout && <p className="booking-notice">{t('演示场地 · 合成座位', 'Demo venue · Synthetic seats')}</p>}
      {operations?.replayEnabled && <p className="booking-notice">{t('课程回放环境 · 设备信号来自回放。', 'Class replay environment · Device signals come from replay.')}</p>}

      <div className={`booking-grid${overview ? ' booking-grid--overview' : ''}`}>
        <div className="booking-workspace">
          {!overview && timePanel}

          <section key="map" ref={mapPanel} className="booking-panel booking-map-panel" aria-labelledby="booking-map-heading">
            <div className="booking-map-heading">
              <div className="booking-panel-heading">
                <div className="booking-heading-icon"><MapPin aria-hidden="true" /></div>
                <div>
                  <h2 id="booking-map-heading" ref={mapHeading} tabIndex={-1}>{guideOpen ? t('楼层导览', 'Floor guide') : t('楼层选座', 'Choose a seat')}</h2>
                  <p className={windowSeats ? 'booking-map-count' : ''} role="status">{mapStatus}</p>
                </div>
              </div>
              <div className="booking-map-controls">
                <div className="booking-floor-switch" role="group" aria-label={t('选择楼层', 'Choose a floor')}>
                  {FLOORS.map((item) => (
                    <button
                      key={item}
                      type="button"
                      className="booking-chip"
                      aria-pressed={floor === item}
                      disabled={submitting}
                      onClick={() => changeFloor(item)}
                    >{floorLabel(item, language)}</button>
                  ))}
                </div>
                {!band && !guideOpen && regions.length > 0 && (
                  <label className="booking-zone-select">
                    <span>{t('分区', 'Zone')}</span>
                    <select
                      value={area}
                      disabled={submitting}
                      onChange={(event) => changeParams({ area: event.target.value, band: null, view: 'seats' })}
                    >
                      <option value="ALL">{t('整层', 'Entire floor')}</option>
                      {regions.map((region) => <option key={region} value={region}>{t(`${region} 区`, `Zone ${region}`)}</option>)}
                    </select>
                  </label>
                )}
                {(lookupError || (!overview && slot)) && (
                  <button
                    className="booking-button booking-button--secondary booking-button--refresh"
                    type="button"
                    disabled={mapLoading || submitting}
                    onClick={refreshMap}
                    aria-label={t('刷新座位状态', 'Refresh seat availability')}
                  ><RefreshCw aria-hidden="true" /><span>{t('刷新', 'Refresh')}</span></button>
                )}
              </div>
            </div>

            {!guideOpen && <div className="booking-layer-switch" role="group" aria-label={t('查看座位信息', 'Seat map information')}>
              <button className="booking-chip" type="button" aria-pressed={!observationMode} onClick={() => setShowObservations(false)}>{t('时段余座', 'Availability')}</button>
              <button className="booking-chip" type="button" aria-pressed={observationMode} onClick={() => setShowObservations(true)}>{t('现场信号', 'Current signals')}</button>
            </div>}
            {lookupError && <p className="booking-notice booking-notice--error" role="alert">{t(...lookupError)}</p>}
            {!overview && !observationMode && windowSeats && freeCount === 0 && (
              <p className="booking-notice">{t('该时段在此分区没有可预约座位。试试其他分区或时段。', 'No seats are available here for this time. Try a different area or time slot.')}</p>
            )}
            {guideOpen || preview.length ? (
              <div className="booking-map-host" aria-busy={!guideOpen && mapLoading}>
                <FloorPlanMap
                  key={`${floor}-${area}-${band?.id ?? ''}`}
                  seats={guideOpen ? guideSeats : visibleOnMap}
                  customLayout={customLayout}
                  floor={floor}
                  area={area}
                  band={band}
                  facility={facility}
                  guideOpen={guideOpen}
                  onBandChange={submitting ? undefined : (nextBand) => {
                    focusMapAfterNavigation.current = true
                    changeParams({ area: 'ALL', band: nextBand.id, view: 'seats', facility: null }, false)
                  }}
                  onOverview={submitting ? undefined : openOverview}
                  onGuideChange={submitting ? undefined : changeGuide}
                  onFloorChange={submitting ? undefined : changeFloor}
                  onAreaChange={submitting ? undefined : (zone) => changeParams({ area: zone, band: null, view: 'seats' })}
                  selectedId={guideOpen ? locatedSeat ?? selected?.id : observationMode ? inspected?.id : selected?.id}
                  mineSeatIds={mineSeatIds}
                  interactive={canSelect}
                  observationMode={observationMode}
                  onSelect={(seat) => {
                    if (observationMode) {
                      setInspectionId(seat.id)
                      return
                    }
                    if (!windowKey || !canSelect) return
                    setSelection({ key: windowKey, id: seat.id })
                    setSubmissionError(null)
                  }}
                />
              </div>
            ) : (
              <div className="booking-map-placeholder">
                <MapPin aria-hidden="true" />
                <p>{mapLoading ? t('正在载入楼层图…', 'Loading the floor map…') : lookupError ? t('楼层图暂时无法显示', 'Floor map unavailable') : t('这个区域暂时没有座位', 'No seats in this area')}</p>
              </div>
            )}
          </section>
          {overview && timePanel}
        </div>

        {observationMode && <aside className="booking-panel booking-confirm-panel" aria-labelledby="booking-observation-heading">
          <h2 id="booking-observation-heading">{t('现场设备上报', 'Current device reports')}</h2>
          {inspected ? (
            <>
              <div className="booking-selected">
                <strong className="booking-seat-number">{inspected.spaceName}</strong>
                <p className="booking-seat-place"><MapPin aria-hidden="true" />{floorLabel(inspected.floor, language)} · {t(`${inspected.area} 区`, `Zone ${inspected.area}`)}</p>
              </div>
              <SeatObservation seat={inspected} configured={operations?.monitoringEnabled} />
            </>
          ) : <p className="booking-notice">{t('点选任意座位查看当前设备信号。', 'Select any seat to see its current device report.')}</p>}
          <button type="button" className="booking-button booking-button--secondary" onClick={() => setShowObservations(false)}>{t('返回时段余座', 'Back to availability')}</button>
        </aside>}

        {!overview && !observationMode && <aside className="booking-panel booking-confirm-panel" aria-labelledby="booking-confirm-heading">
          <h2 id="booking-confirm-heading">{t('预约信息', 'Your booking')}</h2>

          {selected ? (
            <div className="booking-selected" aria-live="polite">
              <div className="booking-seat-mark">
                <span>{t('座位号', 'Seat number')}</span>
                <Armchair aria-hidden="true" />
              </div>
              <strong className="booking-seat-number" id="booking-confirm-seat-number">{selected.spaceName}</strong>
              <p className="booking-seat-place"><MapPin aria-hidden="true" />{selectedPlace}</p>
            </div>
          ) : (
            <div className="booking-selected booking-selected--empty" aria-live="polite">
              <Armchair aria-hidden="true" />
              <div>
                <strong>{slot ? t('尚未选择座位', 'No seat selected') : t('请先选择时段', 'Choose a time first')}</strong>
                <p>{slot
                  ? t('在图中点选一个可预约座位。', 'Choose an available seat on the map.')
                  : t('选定日期和时间后即可选座。', 'Select a date and time to start choosing a seat.')}</p>
              </div>
            </div>
          )}

          {slot && (
            <div className="booking-time-summary" id="booking-confirm-time">
              <Clock3 aria-hidden="true" />
              <div>
                <span>{dateLabel(slot.date, language)}</span>
                <strong>{timeRange}</strong>
              </div>
            </div>
          )}

          {isBookingBanned && (
            <p className="booking-notice booking-notice--error">
              <ShieldAlert aria-hidden="true" />
              {t(`最近 ${rules.penaltyWindowDays} 天累计 ${penaltyReleaseCount} 次缺席，暂时无法预约。`, `Bookings are paused after ${penaltyReleaseCount} no-shows in the last ${rules.penaltyWindowDays} days.`)}
            </p>
          )}
          {!isBookingBanned && atLimit && (
            <p className="booking-notice">{t('该日期的有效预约已达上限，可改选日期。', 'You have reached the booking limit for this date. Try another date.')}</p>
          )}
          {requestedSeat && windowSeats && !selected && (
            <p className="booking-notice">{t('所选座位在这个时段已不可预约，请重选。', 'This seat is no longer available for that time. Choose another one.')}</p>
          )}

          <div className="booking-confirm-actions" data-docked={mobileActions || undefined} data-seat={Boolean(selected) || undefined}>
            {submissionError && <p className="booking-notice booking-notice--error" role="alert">{t(...submissionError)}</p>}
            {selected && (
              <p className="booking-mobile-selection" aria-hidden="true">
                <strong>{t(`${selected.spaceName} 号座位`, `Seat ${selected.spaceName}`)}</strong>
                <span>{timeRange}</span>
              </p>
            )}
            <button
              type="button"
              className="booking-button booking-button--primary booking-confirm-button"
              aria-describedby={selected ? 'booking-confirm-seat-number booking-confirm-time' : slot ? 'booking-confirm-time' : undefined}
              disabled={!selected || !canSelect || sessionLoading}
              onClick={() => void confirmBooking()}
            >
              {submitting ? t('正在提交…', 'Booking…') : user ? t('确认预约', 'Confirm booking') : t('登录并继续', 'Sign in to continue')} <ArrowRight aria-hidden="true" />
            </button>
          </div>

          {selected && (
            <button
              type="button"
              className="booking-seat-locate"
              disabled={submitting}
              onClick={() => {
                focusMapAfterNavigation.current = true
                changeGuide(!guideOpen)
              }}
            >
              <Map aria-hidden="true" />
              {guideOpen ? t('返回座位图', 'Back to seat map') : t('在导览中定位', 'Locate on floor guide')}
            </button>
          )}
          {selected && <SeatObservation seat={selected} configured={operations?.monitoringEnabled} />}
          <p className="booking-quota">
            {user
              ? t(`预约日有效预约 ${myBookingCount}/${rules.maxBookingsPerDay}`, `Open bookings that day ${myBookingCount}/${rules.maxBookingsPerDay}`)
              : t(`每日最多保留 ${rules.maxBookingsPerDay} 条有效预约`, `Up to ${rules.maxBookingsPerDay} open bookings for a day`)}
            {' · '}{t(`单次最多 ${rules.maxDurationMinutes} 分钟`, `Up to ${rules.maxDurationMinutes} min each`)}
          </p>
        </aside>}
      </div>
    </div>
  )
}
