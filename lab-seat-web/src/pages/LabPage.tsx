import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  Armchair,
  ArrowDown,
  ArrowRight,
  ArrowUpRight,
  CalendarDays,
  ChevronDown,
  Clock3,
  Layers3,
  MapPin,
  RefreshCw,
  Search,
  ShieldAlert,
} from 'lucide-react'
import { api } from '../api/client'
import { CampusPhoto } from '../components/CampusPhoto'
import { GuideBanner } from '../components/GuideBanner'
import { FLOOR_LAYOUTS } from '../data/floorBounds'
import { GUIDE_BANDS, type FacilityFilter } from '../data/floorGuide'
import { siteName } from '../data/site'
import { languageLocales, useLanguage, type BilingualText } from '../i18n'
import { useLab } from '../store/LabContext'
import type { FloorId, Seat } from '../types'
import { campusDateISO, campusTimeHM, dateAfterDays, dateLabel, QUICK_TIMES } from './booking'

const floors: FloorId[] = ['4F', '5F']
const floorNames: Record<FloorId, BilingualText> = { '4F': ['四层', 'Floor 4'], '5F': ['五层', 'Floor 5'] }
const demoTotal = floors.reduce((total, floor) => total + FLOOR_LAYOUTS[floor].points.length, 0)

type TimeRange = { startTime: string; endTime: string }
type FloorCounts = Record<FloorId, number | null>

function bookingPath(floor: FloorId, options: Record<string, string> = {}) {
  return `/lab/book?${new URLSearchParams({ floor, ...options })}`
}

function nearestTime(time: string): TimeRange | null {
  const [hours, minutes] = time.split(':').map(Number)
  const start = Math.max(8 * 60, Math.ceil((hours * 60 + minutes + 1) / 15) * 15)
  const closingTime = 22 * 60
  if (start >= closingTime) return null

  function hoursAndMinutes(value: number) {
    return `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`
  }

  return {
    startTime: hoursAndMinutes(start),
    endTime: hoursAndMinutes(Math.min(start + 120, closingTime)),
  }
}

function useFloorCounts(date: string, time: TimeRange | null, refresh: number) {
  const [result, setResult] = useState<{ key: string; counts: FloorCounts } | null>(null)
  const startTime = time?.startTime
  const endTime = time?.endTime
  const key = startTime && endTime ? `${date}/${startTime}/${endTime}/${refresh}` : null

  useEffect(() => {
    if (!key || !startTime || !endTime) return
    const controller = new AbortController()
    const window = { date, startTime, endTime }

    async function count(floor: FloorId) {
      try {
        const { seats } = await api.seats(floor, 'ALL', window, controller.signal)
        return seats.filter((seat) => seat.status === 'free').length
      } catch {
        return null
      }
    }

    void Promise.all([count('4F'), count('5F')]).then(([fourth, fifth]) => {
      if (!controller.signal.aborted) setResult({ key, counts: { '4F': fourth, '5F': fifth } })
    })
    return () => controller.abort()
  }, [date, endTime, key, startTime])

  return result?.key === key ? result.counts : null
}

export function LabPage() {
  const { language, t } = useLanguage()
  const { user, rules, isBookingBanned, penaltyReleaseCount, operations } = useLab()
  const navigate = useNavigate()
  const [now, setNow] = useState(() => new Date())
  const today = campusDateISO(now)
  const lastDate = dateAfterDays(today, 7)
  const currentTime = campusTimeHM(now)
  const customLayout = operations?.layoutSource === 'custom'
  const [customSeats, setCustomSeats] = useState<Partial<Record<FloorId, Seat[]>>>({})
  const [floor, setFloor] = useState<FloorId>('4F')
  const [facility, setFacility] = useState<FacilityFilter>()
  const [date, setDate] = useState(today)
  const [timeChoice, setTimeChoice] = useState('')
  const [nearbyTime, setNearbyTime] = useState<TimeRange | null>(null)
  const [refresh, setRefresh] = useState(0)
  const [error, setError] = useState<'date' | 'past' | null>(null)
  const near = timeChoice === 'nearby' ? nearbyTime : date === today ? nearestTime(currentTime) : null
  const selectedTime = timeChoice === 'nearby' ? nearbyTime : QUICK_TIMES.find((item) => item.startTime === timeChoice)
  const dateIsValid = date >= today && date <= lastDate
  const timeIsPast = date === today && selectedTime && selectedTime.startTime < currentTime
  const time = dateIsValid && selectedTime && !timeIsPast ? selectedTime : null
  const counts = useFloorCounts(date, time, refresh)
  const customTotal = floors.reduce((total, id) => total + (customSeats[id]?.length ?? 0), 0)
  const bookingOptions: Record<string, string> = { date: dateIsValid ? date : today, ...time }
  const guideOptions = { ...bookingOptions, ...(facility ? { facility } : {}), area: 'ALL', view: 'guide' }

  useEffect(() => {
    const interval = window.setInterval(() => setNow(new Date()), 15_000)
    return () => window.clearInterval(interval)
  }, [])

  useEffect(() => {
    if (!customLayout) return
    const controller = new AbortController()
    for (const id of floors) {
      void api.seats(id, 'ALL', undefined, controller.signal).then(({ seats }) => {
        if (!controller.signal.aborted) setCustomSeats((previous) => ({ ...previous, [id]: seats }))
      }).catch(() => {
        // Availability and the booking map each provide their own retry control.
      })
    }
    return () => controller.abort()
  }, [customLayout])

  function findSeats(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const dayAtSubmit = campusDateISO()
    if (date < dayAtSubmit || date > dateAfterDays(dayAtSubmit, 7)) {
      setError('date')
      return
    }
    if (selectedTime && date === dayAtSubmit && selectedTime.startTime < campusTimeHM()) {
      setError('past')
      return
    }

    navigate(bookingPath(floor, guideOptions))
  }

  return (
    <div className="lab-home">
      <section className="home-hero" aria-labelledby="home-title">
        <div className="home-hero-photo"><CampusPhoto /></div>
        <div className="home-hero-copy">
          <p className="home-hero-location"><MapPin size={16} aria-hidden="true" /> {customLayout ? t(siteName.zh, siteName.en) : t('开源演示 · 合成座位', 'Open-source demo · Synthetic seats')}</p>
          <h1 id="home-title">{t('找个座位，', 'A place')}<br /><span>{t('安心自习', 'to focus')}</span></h1>
          <p className="home-hero-description">{t('查看四、五层布局，按时段预约自习座位。', 'Explore floors 4 and 5 and book a study seat.')}</p>
          <a className="home-hero-link" href="#floor-guide">
            {t('查看楼层与设施', 'Explore floors and facilities')} <ArrowDown size={15} aria-hidden="true" />
          </a>
        </div>
      </section>

      <form className="home-search" onSubmit={findSeats} aria-labelledby="home-search-title">
        <div className="home-search-title">
          <span><Search size={23} strokeWidth={1.7} aria-hidden="true" /></span>
          <h2 id="home-search-title">{t('快速找座', 'Find a seat')}</h2>
        </div>
        <label className="lab-field">
          <span id="home-floor-label">{t('楼层', 'Floor')}</span>
          <span className="home-select">
            <select
              aria-labelledby="home-floor-label"
              value={floor}
              onChange={(event) => setFloor(event.target.value === '5F' ? '5F' : '4F')}
            >
              {floors.map((id) => <option key={id} value={id}>{t(`${id} · ${floorNames[id][0]}`, floorNames[id][1])}</option>)}
            </select>
            <ChevronDown size={15} aria-hidden="true" />
          </span>
        </label>
        <label className="lab-field">
          <span>{t('日期', 'Date')}</span>
          <input
            type="date"
            lang={languageLocales[language]}
            min={today}
            max={lastDate}
            value={date}
            onChange={(event) => {
              setDate(event.target.value)
              setTimeChoice('')
              setError(null)
            }}
            required
          />
        </label>
        <label className="lab-field">
          <span id="home-time-label">{t('时段', 'Time slot')}</span>
          <span className="home-select">
            <select
              aria-labelledby="home-time-label"
              value={timeChoice}
              onChange={(event) => {
                if (event.target.value === 'nearby') setNearbyTime(near)
                setTimeChoice(event.target.value)
                setError(null)
              }}
            >
              <option value="">{t('稍后选择', 'Choose later')}</option>
              {near ? <option value="nearby">{t('最近时段', 'Next slot')} · {near.startTime}–{near.endTime}</option> : null}
              {QUICK_TIMES.map((item) => (
                <option
                  key={item.startTime}
                  value={item.startTime}
                  disabled={date === today && item.startTime < currentTime}
                >
                  {item.startTime}–{item.endTime}
                </option>
              ))}
            </select>
            <ChevronDown size={15} aria-hidden="true" />
          </span>
        </label>
        <button className="lab-primary home-search-button" type="submit">
          {t('查找座位', 'Show seats')} <ArrowRight size={17} aria-hidden="true" />
        </button>
        {error || timeIsPast ? (
          <p className="lab-form-error home-search-error" role="alert">
            {error === 'date'
              ? t('请选择今天起七天内的日期。', 'Choose a date within the next seven days.')
              : t('所选时段已过，请选择其他时段。', 'The selected time has passed. Choose another slot.')}
          </p>
        ) : null}
      </form>

      <section className="home-floor-section" id="floor-guide" aria-labelledby="floor-guide-title">
        <div className="home-section-heading">
          <div>
            <h2 id="floor-guide-title">{t('楼层导览', 'Floor guide')}</h2>
            <p>
              {time
                ? `${dateLabel(date, language)} · ${time.startTime}–${time.endTime}`
                : customLayout && !customTotal
                  ? t('选定时段后可比较两层余座。', 'Choose a time slot to compare availability.')
                  : t(`共 ${customLayout ? customTotal : demoTotal} 个座位。选定时段后可比较两层余座。`, `${customLayout ? customTotal : demoTotal} seats. Choose a time slot to compare availability.`)}
            </p>
          </div>
          <div className="home-floor-actions">
            {time ? (
              <button className="home-text-link" type="button" onClick={() => setRefresh((value) => value + 1)}>
                <RefreshCw size={14} aria-hidden="true" /> {t('刷新可约数', 'Refresh availability')}
              </button>
            ) : null}
          </div>
        </div>
        <div className="home-floor-board">
          <div className="home-floor-list" role="group" aria-label={t('选看楼层', 'Select a floor')}>
            {floors.map((id) => {
              const seats = customSeats[id]
              const seatCount = customLayout ? seats?.length : FLOOR_LAYOUTS[id].points.length
              const areaCount = customLayout && seats ? new Set(seats.map((seat) => seat.area)).size : GUIDE_BANDS[id].length
              const available = counts?.[id]
              return (
                <button
                  className="home-floor-option"
                  key={id}
                  type="button"
                  aria-pressed={floor === id}
                  onClick={() => setFloor(id)}
                >
                  <span className="home-floor-number">{id}</span>
                  <span className="home-floor-option-label">
                    <strong>{t(`${floorNames[id][0]}自习区`, `${floorNames[id][1]} study seats`)}</strong>
                    {seatCount !== undefined && (
                      <span>
                        {t(`${areaCount} 个分区`, `${areaCount} zones`)} · <span className="whitespace-nowrap">{t(`${seatCount} 座`, `${seatCount} seats`)}</span>
                      </span>
                    )}
                    {time ? (
                      <span className="home-floor-availability" role="status">
                        {available === undefined
                          ? t('正在查询余座…', 'Checking availability…')
                          : available === null
                            ? t('暂时无法查询', 'Availability unavailable')
                            : available === 0
                              ? t('该时段无可约座位', 'No seats available')
                              : t(`可约 ${available} 座`, `${available} available`)}
                      </span>
                    ) : null}
                  </span>
                  <ArrowRight className="home-floor-option-arrow" size={17} aria-hidden="true" />
                </button>
              )
            })}
          </div>

          <div className="home-floor-detail">
            <div className="home-floor-detail-heading">
              <h3>
                <Layers3 size={18} strokeWidth={1.75} aria-hidden="true" /> {t(`${floorNames[floor][0]}座位与设施`, `${floorNames[floor][1]} seats and facilities`)}
              </h3>
              <Link className="home-text-link" to={bookingPath(floor, guideOptions)}>
                {t('打开预约地图', 'Open booking map')} <ArrowUpRight size={16} aria-hidden="true" />
              </Link>
            </div>
            <GuideBanner
              floor={floor}
              facility={facility}
              customSeats={customLayout ? customSeats[floor] ?? [] : undefined}
              onFacilityChange={setFacility}
              onBandChange={(band) => navigate(bookingPath(floor, { ...guideOptions, band: band.id, view: 'seats' }))}
              onFloorChange={setFloor}
              onAreaChange={(area) => navigate(bookingPath(floor, { ...guideOptions, area, view: 'seats' }))}
            />
          </div>
        </div>
      </section>

      {user && (isBookingBanned || penaltyReleaseCount > 0) ? (
        <div className="home-account-notice" role="status">
          <ShieldAlert size={20} aria-hidden="true" />
          <p>
            {isBookingBanned ? t('预约权限暂时受限。', 'Booking is temporarily restricted. ') : ''}
            {t(
              `近 ${rules.penaltyWindowDays} 天有 ${penaltyReleaseCount} 次缺席记录。`,
              `${penaltyReleaseCount} ${penaltyReleaseCount === 1 ? 'no-show' : 'no-shows'} in the past ${rules.penaltyWindowDays} days.`,
            )}
          </p>
          <Link className="home-text-link" to="/bookings">{t('查看我的预约', 'My bookings')} <ArrowRight size={16} aria-hidden="true" /></Link>
        </div>
      ) : null}

      <section className="home-rules" aria-labelledby="home-rules-title">
        <h2 id="home-rules-title">{t('预约须知', 'Booking rules')}</h2>
        <div className="home-rules-list">
          <div>
            <CalendarDays size={21} strokeWidth={1.75} aria-hidden="true" />
            <div>
              <h3>{t('预约上限', 'Booking limits')}</h3>
              <p>{t(`同一天最多保留 ${rules.maxBookingsPerDay} 条有效预约，每次最多 ${rules.maxDurationMinutes} 分钟。`, `Hold up to ${rules.maxBookingsPerDay} open bookings for a given day, ${rules.maxDurationMinutes} minutes per booking.`)}</p>
            </div>
          </div>
          <div>
            <Clock3 size={21} strokeWidth={1.75} aria-hidden="true" />
            <div>
              <h3>{t('座位释放', 'Seat release')}</h3>
              <p>{t(
                `到座后提交现场座位码。已核实到场后，持续无人 ${rules.emptyReleaseMinutes} 分钟可释放座位，不计缺席。`,
                `Check in at your seat. After verified arrival, ${rules.emptyReleaseMinutes} minutes without a person can release the seat without a no-show.`,
              )}</p>
            </div>
          </div>
          <div>
            <Armchair size={21} strokeWidth={1.75} aria-hidden="true" />
            <div>
              <h3>{t('缺席记录', 'No-shows')}</h3>
              <p>{t(
                `未签到且开始后持续可靠地检测到无人无物达 ${rules.graceMinutes} 分钟才记缺席。近 ${rules.penaltyWindowDays} 天达 ${rules.penaltyReleasesPerWeek} 次暂停新预约。`,
                `A no-show requires no check-in and ${rules.graceMinutes} minutes of reliably detected vacancy after the start. ${rules.penaltyReleasesPerWeek} no-shows in ${rules.penaltyWindowDays} days pauses new bookings.`,
              )}</p>
            </div>
          </div>
        </div>
      </section>
    </div>
  )
}
