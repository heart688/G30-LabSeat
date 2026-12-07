import { randomUUID } from 'node:crypto'
import { MONITORED_SEATS, OBSERVATION_MAX_AGE_MS, OBSERVATION_MAX_GAP_MS, REPLAY_ENABLED, RULES, SENSOR_KEY } from '../config.js'
import { SEAT_BY_ID } from '../data/seats.js'
import { getDb } from '../db/index.js'
import { store } from '../store.js'
import type {
  AttendanceStatus, Booking, BookingEvidence, BookingView, FloorId, MonitoringState, Observation,
  ObservationState, ReleaseReason, ReviewDecision, SeatHold, SeatView, User,
} from '../types.js'
import { operationalNow } from './clock.js'
import { rangesOverlap } from './slots.js'
import { addDaysISO, atCampus, chinaDateISO, chinaTimeHM, DAY_MS, isDateISO, isTimeHM, MINUTE_MS, minutesBetween } from './time.js'

export type ServiceFailure = { code: string; error: string }
type BookingResult = { booking: BookingView } | ServiceFailure
type BookingInput = { seatId: string; date?: string; startTime: string; endTime: string }
type AttendanceAction = 'check-in' | 'leave' | 'return'
type DemoReleaseReason = 'late' | 'empty' | 'timeout'

const notFound: ServiceFailure = { code: 'BOOKING_NOT_FOUND', error: 'Booking not found.' }
const closed: ServiceFailure = { code: 'BOOKING_CLOSED', error: 'Booking is already closed.' }

function isOpen(booking: Booking): boolean {
  return booking.status === 'upcoming' || booking.status === 'active'
}

function isAbsent(state: ObservationState): boolean {
  return state === 'vacant' || state === 'items_only'
}

function isFresh(timestamp: string, now: Date): boolean {
  const age = now.getTime() - Date.parse(timestamp)
  return age >= 0 && age <= OBSERVATION_MAX_GAP_MS
}

function inWindow(booking: Booking, now: Date): boolean {
  const time = now.getTime()
  return time >= atCampus(booking.date, booking.startTime) && time < atCampus(booking.date, booking.endTime)
}

function nowBlocked(booking: Booking, hold = store.seatHold(booking.seatId)): boolean {
  return Boolean(hold && hold.bookingId !== booking.id)
}

function activePenalties(userId: string, now: Date): string[] {
  const since = new Date(now.getTime() - RULES.penaltyWindowDays * DAY_MS)
  return store.verifiedPenaltyTimestamps(userId, since.toISOString(), now.toISOString())
}

export function penaltySummary(userId: string, now = operationalNow()) {
  const strikes = activePenalties(userId, now)
  const limitingStrike = strikes[RULES.penaltyReleasesPerWeek - 1]
  const bookingRestrictionUntil = limitingStrike
    ? new Date(Date.parse(limitingStrike) + RULES.penaltyWindowDays * DAY_MS).toISOString()
    : undefined
  return {
    penaltyReleaseCount: strikes.length,
    isBookingBanned: Boolean(bookingRestrictionUntil),
    ...(bookingRestrictionUntil ? { bookingRestrictionUntil } : {}),
  }
}

export function myBookingsTodayCount(userId: string, now = operationalNow()): number {
  const date = chinaDateISO(now)
  return store.bookingsByUser(userId).filter((booking) => booking.date === date && isOpen(booking)).length
}

function attendanceStatus(booking: Booking, evidence: BookingEvidence | null, now: Date): AttendanceStatus {
  if (!booking.checkedInAt) return isOpen(booking) ? 'awaiting_check_in' : 'unverified'
  if (!booking.attendanceVerifiedAt) return isOpen(booking) ? 'check_in_pending' : 'unverified'
  if (!isOpen(booking)) return booking.releaseReason === 'empty' ? 'away' : 'unverified'
  if (booking.awayRequestedAt) return 'away'
  if (!evidence || !isFresh(evidence.observedAt, now)) return 'unverified'
  if (evidence.state === 'person_present') return 'present'
  return isAbsent(evidence.state) ? 'away' : 'unverified'
}

export function bookingView(booking: Booking, now = operationalNow()): BookingView {
  const seat = SEAT_BY_ID.get(booking.seatId)
  const evidence = store.bookingEvidence(booking.id)
  const attendance = attendanceStatus(booking, evidence, now)
  const review = store.bookingReview(booking.id)
  const penaltyApplied = store.hasVerifiedPenalty(booking.id)
  const clearanceRequired = isOpen(booking) && inWindow(booking, now) && nowBlocked(booking)
  const canAttend = isOpen(booking) && inWindow(booking, now) && !clearanceRequired
  const awaySince = attendance === 'away' && evidence?.absenceSince &&
    (isFresh(evidence.observedAt, now) || booking.releaseReason === 'empty')
    ? evidence.absenceSince : undefined
  return {
    ...booking,
    ...(seat ? { seatCode: seat.spaceCode, seatName: seat.spaceName } : {}),
    attendanceStatus: attendance,
    ...(awaySince ? { awaySince } : {}),
    ...(review ? { review } : {}),
    penaltyApplied,
    clearanceRequired,
    actions: {
      checkIn: canAttend && !booking.attendanceVerifiedAt,
      leave: canAttend && Boolean(booking.attendanceVerifiedAt) && attendance !== 'away',
      return: canAttend && attendance === 'away' && Boolean(booking.attendanceVerifiedAt),
      review: penaltyApplied && !review,
      cancel: isOpen(booking),
    },
  }
}

function finishBooking(booking: Booking, reason: Exclude<ReleaseReason, null>, now: Date, verified = false) {
  booking.status = reason === 'manual' ? 'cancelled' : reason === 'timeout' ? 'completed' : 'released'
  booking.releaseReason = reason
  booking.releasedAt = now.toISOString()
  store.updateBooking(booking)
  if (verified && !booking.demonstration && reason === 'late') {
    store.addVerifiedPenalty(booking, booking.releasedAt)
  }
}

function advanceBooking(booking: Booking, now: Date, evidence = store.bookingEvidence(booking.id)) {
  if (!isOpen(booking)) return
  const start = atCampus(booking.date, booking.startTime)
  const time = now.getTime()
  if (time >= atCampus(booking.date, booking.endTime)) {
    finishBooking(booking, 'timeout', now)
    return
  }
  if (time < start) return
  if (booking.status === 'upcoming') {
    booking.status = 'active'
    store.updateBooking(booking)
  }
  if (!evidence?.absenceSince || !isAbsent(evidence.state) || !isFresh(evidence.observedAt, now) || nowBlocked(booking)) return

  const absentSince = Date.parse(evidence.absenceSince)
  const lastObserved = Date.parse(evidence.observedAt)
  if (booking.attendanceVerifiedAt) {
    const absenceStart = Math.max(absentSince, Date.parse(booking.attendanceVerifiedAt))
    if (lastObserved - absenceStart >= RULES.emptyReleaseMinutes * MINUTE_MS) {
      finishBooking(booking, 'empty', now)
    }
    return
  }
  const vacancyStart = evidence.vacancySince ? Date.parse(evidence.vacancySince) : Infinity
  const grace = RULES.graceMinutes * MINUTE_MS
  if (evidence.sawPerson || vacancyStart > start + OBSERVATION_MAX_GAP_MS || lastObserved - vacancyStart < grace) return
  if (booking.checkedInAt) {
    store.queueReview(booking.id, 'attendance_conflict', 'Attendance claim conflicts with continuous trusted vacancy.', now.toISOString())
    return
  }
  finishBooking(booking, 'late', now, true)
}

function advanceOpenBookings(now: Date): void {
  for (const booking of store.activeBookings()) advanceBooking(booking, now)
}

export function advanceBookings(now = operationalNow()): void {
  getDb().transaction(() => advanceOpenBookings(now)).immediate()
}

export function listAreas(floor: FloorId) {
  const map = new Map<string, number>()
  for (const seat of SEAT_BY_ID.values()) {
    if (seat.floor === floor) map.set(seat.area, (map.get(seat.area) ?? 0) + 1)
  }
  return [...map.entries()]
    .sort(([first], [second]) => first.localeCompare(second))
    .map(([area, count]) => ({ floor, area, label: `${floor} zone ${area}`, count }))
}

function observationView(seatId: string, observation: Observation | undefined, hold: SeatHold | undefined, now: Date) {
  const sensorReading = observation && observation.sourceId !== 'operator-review' ? observation : undefined
  const covered = Boolean(SENSOR_KEY && (MONITORED_SEATS?.has(seatId) ?? sensorReading))
  const live = covered && sensorReading && isFresh(sensorReading.timestamp, now)
  const monitoringState: MonitoringState = !covered ? 'uncovered' : live ? 'online' : 'offline'
  return {
    observationState: live ? sensorReading.state : 'unknown' as const,
    monitoringState,
    ...(sensorReading ? { observedAt: sensorReading.timestamp } : {}),
    ...(hold ? { holdReason: hold.reason } : {}),
  }
}

export function seatViews(
  floor?: FloorId,
  area?: string,
  window?: { date: string; startTime: string; endTime: string },
  now = operationalNow(),
): SeatView[] {
  advanceBookings(now)
  const instant = now.getTime()
  const immediate = window && atCampus(window.date, window.startTime) <= instant &&
    atCampus(window.date, window.endTime) > instant
  const active = store.activeBookings()
  const observations = store.latestObservations()
  const holds = store.seatHolds()
  const bySeat = new Map<string, Booking>()
  if (window) {
    for (const booking of active) {
      if (booking.date === window.date && rangesOverlap(window.startTime, window.endTime, booking.startTime, booking.endTime)) {
        const previous = bySeat.get(booking.seatId)
        if (!previous || (inWindow(booking, now) && !inWindow(previous, now))) bySeat.set(booking.seatId, booking)
      }
    }
  }
  return [...SEAT_BY_ID.values()]
    .filter((seat) => (!floor || seat.floor === floor) && (!area || area === 'ALL' || seat.area === area))
    .map((seat): SeatView => {
      const observation = observations.get(seat.id)
      const hold = holds.get(seat.id)
      const record = { ...seat, ...observationView(seat.id, observation, hold, now) }
      if (seat.blocked) return { ...record, status: 'blocked' }
      if (!window) return { ...record, status: 'preview' }
      const clash = bySeat.get(seat.id)
      if (clash) {
        const inUse = immediate && inWindow(clash, now) && record.observationState === 'person_present' &&
          observation?.bookingId === clash.id && (!hold || hold.bookingId === clash.id)
        return { ...record, status: inUse ? 'in_use' : 'booked', bookingId: clash.id }
      }
      if (immediate && hold) return { ...record, status: hold.reason === 'person_present' ? 'in_use' : 'blocked' }
      return { ...record, status: 'free' }
    })
}

export function seatAvailability(seatId: string, date = chinaDateISO(operationalNow()), now = operationalNow()) {
  const seat = SEAT_BY_ID.get(seatId)
  if (!seat) return null
  advanceBookings(now)
  const busy = store.activeBookings().filter((booking) => booking.seatId === seatId && booking.date === date)
    .map(({ startTime, endTime, status }) => ({ startTime, endTime, status }))
  return {
    seatId, date, seatLabel: seat.label, spaceCode: seat.spaceCode, spaceName: seat.spaceName, busy, slots: [],
    ...observationView(seatId, store.latestObservation(seatId) ?? undefined, store.seatHold(seatId) ?? undefined, now),
  }
}

export function createBooking(user: User, input: BookingInput, now = operationalNow()): BookingResult {
  return getDb().transaction((): BookingResult => {
    advanceOpenBookings(now)
    if (penaltySummary(user.id, now).isBookingBanned) {
      return {
        code: 'BOOKING_RESTRICTED',
        error: `Booking locked: ${RULES.penaltyReleasesPerWeek} absence releases in ${RULES.penaltyWindowDays} days.`,
      }
    }
    const seat = SEAT_BY_ID.get(input.seatId)
    if (!seat) return { code: 'SEAT_NOT_FOUND', error: 'Seat not found.' }
    if (seat.blocked) return { code: 'SEAT_BLOCKED', error: 'This seat is blocked.' }

    const firstDay = chinaDateISO(now)
    const lastDay = addDaysISO(firstDay, 7)
    const date = input.date ?? firstDay
    if (!isDateISO(date) || date < firstDay || date > lastDay) {
      return { code: 'INVALID_DATE', error: `Bookings are open from ${firstDay} through ${lastDay}.` }
    }
    if (!isTimeHM(input.startTime) || !isTimeHM(input.endTime)) {
      return { code: 'INVALID_TIME', error: 'Provide valid start and end times.' }
    }
    const minutes = minutesBetween(input.startTime, input.endTime)
    if (minutes <= 0) return { code: 'INVALID_TIME', error: 'End time must be after start time.' }
    if (minutes > RULES.maxDurationMinutes) {
      return { code: 'DURATION_LIMIT', error: `Max duration is ${RULES.maxDurationMinutes} minutes.` }
    }
    if (date === firstDay && input.startTime < chinaTimeHM(now)) {
      return { code: 'START_PASSED', error: 'That start time has already passed.' }
    }

    const onDate = store.activeBookings().filter((booking) => booking.date === date)
    const offTime = ({ startTime, endTime }: Booking) => rangesOverlap(input.startTime, input.endTime, startTime, endTime)
    if (onDate.some((booking) => booking.seatId === seat.id && offTime(booking))) {
      return { code: 'SEAT_CONFLICT', error: 'This seat is already booked for that time.' }
    }
    const owned = onDate.filter((booking) => booking.userId === user.id)
    if (owned.some(offTime)) {
      return { code: 'USER_TIME_CONFLICT', error: 'You already have a booking that overlaps this time.' }
    }
    if (owned.length >= RULES.maxBookingsPerDay) {
      return { code: 'DAILY_LIMIT', error: `You already have ${RULES.maxBookingsPerDay} bookings on ${date}.` }
    }
    if (atCampus(date, input.startTime) <= now.getTime() && store.seatHold(seat.id)) {
      return { code: 'SEAT_NEEDS_CLEARANCE', error: 'This seat still needs to be cleared before use.' }
    }

    const booking: Booking = {
      id: `bk-${randomUUID()}`, seatId: seat.id, seatLabel: seat.label, floor: seat.floor, area: seat.area,
      userId: user.id, date, startTime: input.startTime, endTime: input.endTime,
      status: atCampus(date, input.startTime) <= now.getTime() ? 'active' : 'upcoming',
      releaseReason: null, createdAt: now.toISOString(),
      ...(REPLAY_ENABLED ? { demonstration: true } : {}),
    }
    store.insertBooking(booking)
    return { booking: bookingView(booking, now) }
  }).immediate()
}

function ownedBooking(user: User, id: string): Booking | null {
  const booking = store.bookingById(id)
  return booking?.userId === user.id ? booking : null
}

export function cancelBooking(user: User, id: string, now = operationalNow()): BookingResult {
  return getDb().transaction((): BookingResult => {
    const booking = ownedBooking(user, id)
    if (!booking) return notFound
    advanceBooking(booking, now)
    if (booking.status === 'cancelled') return { booking: bookingView(booking, now) }
    if (!isOpen(booking)) return closed
    finishBooking(booking, 'manual', now)
    const review = store.bookingReview(booking.id)
    if (review?.kind === 'attendance_conflict' && review.status === 'pending') {
      store.resolveReview(booking.id, 'overturned', 'Booking was cancelled before an absence was verified.', now.toISOString())
    }
    return { booking: bookingView(booking, now) }
  }).immediate()
}

export function simulateRelease(user: User, id: string, reason: DemoReleaseReason, now = operationalNow()): BookingResult {
  return getDb().transaction((): BookingResult => {
    const booking = ownedBooking(user, id)
    if (!booking) return notFound
    advanceBooking(booking, now)
    if (!isOpen(booking)) return closed
    booking.demonstration = true
    finishBooking(booking, reason, now)
    return { booking: bookingView(booking, now) }
  }).immediate()
}

function verifyAttendance(booking: Booking, observedAt: string) {
  if (!booking.checkedInAt || booking.attendanceVerifiedAt) return
  const observationTime = Date.parse(observedAt)
  const checkInTime = Date.parse(booking.checkedInAt)
  if (Math.abs(observationTime - checkInTime) > OBSERVATION_MAX_GAP_MS) return
  booking.attendanceVerifiedAt = new Date(Math.max(observationTime, checkInTime)).toISOString()
  store.updateBooking(booking)
}

export function actOnAttendance(
  user: User,
  id: string,
  action: AttendanceAction,
  seatCode: string | undefined,
  now = operationalNow(),
): BookingResult {
  return getDb().transaction((): BookingResult => {
    const booking = ownedBooking(user, id)
    if (!booking) return notFound
    advanceBooking(booking, now)
    if (!isOpen(booking)) return closed
    if (!inWindow(booking, now)) {
      return { code: 'ATTENDANCE_OUTSIDE_WINDOW', error: 'Attendance actions are available during the booked time.' }
    }
    if (nowBlocked(booking)) {
      return { code: 'SEAT_NEEDS_CLEARANCE', error: 'This seat still needs to be cleared before use.' }
    }
    if (action !== 'leave' && SEAT_BY_ID.get(booking.seatId)?.spaceCode.toUpperCase() !== seatCode?.trim().toUpperCase()) {
      return { code: 'SEAT_CODE_MISMATCH', error: 'The seat code does not match this booking.' }
    }
    const checkedAt = now.toISOString()
    const evidence = store.bookingEvidence(booking.id)
    const present = evidence?.state === 'person_present' && isFresh(evidence.observedAt, now)
    if (action === 'check-in') {
      if (!booking.attendanceVerifiedAt) booking.checkedInAt = checkedAt
      if (present) verifyAttendance(booking, evidence.observedAt)
    } else {
      if (!booking.attendanceVerifiedAt) {
        return { code: 'ATTENDANCE_UNVERIFIED', error: 'Check-in must be verified before leaving or returning.' }
      }
      if (action === 'leave') booking.awayRequestedAt ??= checkedAt
      if (action === 'return') {
        booking.returnedAt = checkedAt
        if (present && (!booking.awayRequestedAt || evidence.observedAt >= booking.awayRequestedAt)) {
          delete booking.awayRequestedAt
        }
      }
    }
    store.updateBooking(booking)
    return { booking: bookingView(booking, now) }
  }).immediate()
}

function captureEvidence(booking: Booking, observation: Observation, blocked: boolean) {
  const previous = store.bookingEvidence(booking.id)
  const continuous = previous && previous.sourceId === observation.sourceId &&
    Date.parse(observation.timestamp) - Date.parse(previous.observedAt) <= OBSERVATION_MAX_GAP_MS
  const absenceSince = isAbsent(observation.state) && !blocked
    ? (continuous && previous.absenceSince ? previous.absenceSince : observation.timestamp) : null
  const vacancySince = observation.state === 'vacant' && !blocked
    ? (continuous && previous.vacancySince ? previous.vacancySince : observation.timestamp) : null
  const evidence: BookingEvidence = {
    bookingId: booking.id,
    state: observation.state,
    sourceId: observation.sourceId,
    observedAt: observation.timestamp,
    absenceSince,
    vacancySince,
    sawPerson: Boolean(previous?.sawPerson || observation.state === 'person_present'),
  }
  store.saveBookingEvidence(evidence)
  return evidence
}

function applySeatObservation(observation: Observation, priorHold: SeatHold | null) {
  if (observation.state === 'vacant') {
    if (priorHold) store.clearSeatHold(observation.seatId)
  } else if (observation.state !== 'unknown') {
    store.saveSeatHold({
      seatId: observation.seatId,
      bookingId: priorHold ? priorHold.bookingId : observation.bookingId,
      reason: observation.state,
      since: priorHold?.since ?? observation.timestamp,
    })
  }
}

export function applyObservation(input: Omit<Observation, 'bookingId'>, now = operationalNow()) {
  return getDb().transaction(() => {
    const previousEvent = store.observationById(input.eventId)
    if (previousEvent) {
      const same = previousEvent.seatId === input.seatId && previousEvent.sourceId === input.sourceId &&
        previousEvent.state === input.state && previousEvent.timestamp === input.timestamp
      return same
        ? { duplicate: true, bookingId: previousEvent.bookingId, releasedBooking: null }
        : { code: 'EVENT_ID_CONFLICT', error: 'This observation ID was already used for different data.' }
    }
    const age = now.getTime() - Date.parse(input.timestamp)
    if (!Number.isFinite(age) || age < 0 || age > OBSERVATION_MAX_AGE_MS) {
      return { code: 'OBSERVATION_CLOCK', error: 'Observation must be current and cannot be from the future.' }
    }
    const seat = SEAT_BY_ID.get(input.seatId)
    if (!seat || seat.blocked) return { code: 'SEAT_NOT_FOUND', error: 'Bookable seat not found.' }
    const previous = store.latestObservation(input.seatId)
    const clearance = store.latestClearance(input.seatId)
    if ((previous && input.timestamp <= previous.timestamp) || (clearance && input.timestamp <= clearance)) {
      return { code: 'STALE_OBSERVATION', error: 'Observation precedes the last accepted evidence.' }
    }

    const observedAt = new Date(input.timestamp)
    let booking = store.currentBookingForSeat(
      input.seatId, chinaDateISO(observedAt), chinaTimeHM(observedAt), input.timestamp,
    )
    if (booking && !inWindow(booking, now) && atCampus(booking.date, booking.endTime) <= now.getTime()) {
      advanceBooking(booking, now)
      booking = null
    }
    const observation: Observation = { ...input, bookingId: booking?.id ?? null }
    store.insertObservation(observation)
    const priorHold = store.seatHold(input.seatId)
    applySeatObservation(observation, priorHold)
    if (!booking) return { duplicate: false, bookingId: null, releasedBooking: null }

    const blocked = nowBlocked(booking, priorHold)
    const evidence = captureEvidence(booking, observation, blocked)
    if (!blocked && observation.state === 'person_present') {
      verifyAttendance(booking, observation.timestamp)
      if (booking.awayRequestedAt && observation.timestamp >= booking.awayRequestedAt &&
          (!booking.returnedAt || observation.timestamp >= booking.returnedAt)) {
        delete booking.awayRequestedAt
        store.updateBooking(booking)
      }
    }
    advanceBooking(booking, now, evidence)
    return {
      duplicate: false,
      bookingId: booking.id,
      releasedBooking: booking.status === 'released' ? bookingView(booking, now) : null,
    }
  }).immediate()
}

export function requestReview(user: User, id: string, message: string, now = operationalNow()): BookingResult {
  return getDb().transaction((): BookingResult => {
    const booking = ownedBooking(user, id)
    if (!booking) return notFound
    if (store.bookingReview(id)) return { booking: bookingView(booking, now) }
    if (!store.hasVerifiedPenalty(id)) {
      return { code: 'REVIEW_UNAVAILABLE', error: 'This booking has no verified absence to review.' }
    }
    store.queueReview(id, 'penalty_appeal', message, now.toISOString())
    return { booking: bookingView(booking, now) }
  }).immediate()
}

export function decideReview(id: string, decision: ReviewDecision, note: string, now = operationalNow()) {
  return getDb().transaction(() => {
    const booking = store.bookingById(id)
    if (!booking) return notFound
    const review = store.bookingReview(id)
    if (review?.status === decision) return { booking: bookingView(booking, now), ...penaltySummary(booking.userId, now) }
    const confirmingDisputedAbsence = decision === 'upheld' && review?.kind === 'attendance_conflict'
    if (confirmingDisputedAbsence && (booking.attendanceVerifiedAt || booking.status === 'cancelled')) {
      return { code: 'REVIEW_CONFLICT', error: 'Verified attendance or cancellation prevents recording an absence.' }
    }
    if (!store.resolveReview(id, decision, note, now.toISOString())) {
      return { code: 'REVIEW_UNAVAILABLE', error: 'This booking has no pending review.' }
    }
    if (decision === 'overturned') store.overturnPenalty(id, now.toISOString())
    if (confirmingDisputedAbsence) finishBooking(booking, 'late', now, true)
    return { booking: bookingView(booking, now), ...penaltySummary(booking.userId, now) }
  }).immediate()
}

export function userBookings(userId: string, now = operationalNow()): BookingView[] {
  advanceBookings(now)
  return store.bookingsByUser(userId).map((booking) => bookingView(booking, now))
}

export function getUserBooking(userId: string, id: string, now = operationalNow()): BookingView | null {
  advanceBookings(now)
  const booking = store.bookingById(id)
  return booking?.userId === userId ? bookingView(booking, now) : null
}
