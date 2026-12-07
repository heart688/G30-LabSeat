import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import Database from 'better-sqlite3'
import type { ObservationState, SeatRecord } from '../src/types.js'

const directory = mkdtempSync(path.join(tmpdir(), 'labseat-lifecycle-'))
const { ALL_SEATS } = await import('../src/data/seats.js')
const [a, b, c, d, e, f, g, h, i, j, k] = ALL_SEATS.filter((seat) => !seat.blocked)
process.env['LABSEAT_DATA_DIR'] = directory
delete process.env['LABSEAT_LAYOUT_DIR']
process.env['LABSEAT_SENSOR_KEY'] = 'test-sensor'
process.env['LABSEAT_REVIEW_KEY'] = 'test-review'
process.env['LABSEAT_DEMO_ENABLED'] = '1'
process.env['LABSEAT_REPLAY_ENABLED'] = '0'
process.env['LABSEAT_SENSOR_BINDINGS'] = JSON.stringify({ camera: [a.id, b.id] })

const legacyDb = new Database(path.join(directory, 'labseat.db'))
legacyDb.exec(`
  CREATE TABLE users (id TEXT PRIMARY KEY, student_id TEXT NOT NULL UNIQUE, name TEXT NOT NULL);
  CREATE TABLE bookings (
    id TEXT PRIMARY KEY, seat_id TEXT NOT NULL, seat_label TEXT NOT NULL, floor TEXT NOT NULL,
    area TEXT NOT NULL, user_id TEXT NOT NULL REFERENCES users(id), date TEXT NOT NULL,
    start_time TEXT NOT NULL, end_time TEXT NOT NULL, status TEXT NOT NULL, release_reason TEXT,
    created_at TEXT NOT NULL, released_at TEXT
  );
  CREATE TABLE penalty_events (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL, booking_id TEXT NOT NULL, reason TEXT NOT NULL, created_at TEXT NOT NULL
  );
  INSERT INTO users VALUES ('user-legacy', 'legacy', 'Legacy');
  INSERT INTO bookings VALUES ('legacy-release', 'legacy-seat', 'legacy-label', '4F', 'A',
    'user-legacy', '2027-04-01', '09:00', '10:00', 'released', 'empty',
    '2027-04-01T00:00:00.000Z', '2027-04-01T01:15:00.000Z');
  INSERT INTO penalty_events VALUES ('legacy-strike', 'user-legacy', 'legacy-release', 'empty', '2027-04-01T01:15:00.000Z');
`)
legacyDb.close()

const { closeDb } = await import('../src/db/index.js')
const { store } = await import('../src/store.js')
const svc = await import('../src/services/bookingService.js')
const { atCampus, chinaDateISO } = await import('../src/services/time.js')
const { createApp } = await import('../src/app.js')

after(() => {
  closeDb()
  rmSync(directory, { recursive: true, force: true })
})

const student = () => store.upsertUser(randomUUID(), 'Synthetic user')
const time = (day: number, hm: string) => new Date(`2027-04-${String(day).padStart(2, '0')}T${hm}:00+08:00`)
const delta = (now: Date, seconds: number) => new Date(now.getTime() + seconds * 1000)
const make = (user: ReturnType<typeof student>, seat: SeatRecord, start: Date, endTime = '10:00', startTime = '09:00') =>
  svc.createBooking(user, { seatId: seat.id, date: chinaDateISO(start), startTime, endTime }, delta(start, -60))
const expected = <T extends { error?: string } | { booking: unknown }>(result: T): Extract<T, { booking: unknown }> => {
  assert.ok('booking' in result, JSON.stringify(result))
  return result as Extract<T, { booking: unknown }>
}
const emit = (seat: SeatRecord, state: ObservationState, seenAt: Date, now = seenAt, eventId = randomUUID(), sourceId = 'camera') =>
  svc.applyObservation({ eventId, sourceId, seatId: seat.id, state, timestamp: seenAt.toISOString() }, now)
function signal(seat: SeatRecord, state: ObservationState, start: Date, end: number, offset = 0) {
  for (let seconds = offset; seconds <= end; seconds += 15) {
    const result = emit(seat, state, delta(start, seconds))
    assert.ok(!('error' in result), JSON.stringify(result))
  }
}
const view = (booking: { id: string; userId: string }, now: Date) => svc.getUserBooking(booking.userId, booking.id, now)!

test('migrates legacy records without adopting an old unverified strike', () => {
  const records = svc.userBookings('user-legacy', time(2, '09:00'))
  assert.equal(records[0]?.id, 'legacy-release')
  assert.equal(records[0]?.releaseReason, 'empty')
  assert.equal(records[0]?.penaltyApplied, false)
  assert.equal(svc.penaltySummary('user-legacy', time(2, '09:00')).penaltyReleaseCount, 0)
})

test('campus midnight, one user per overlap, one booking per seat and open daily quota', () => {
  const start = time(3, '09:00')
  const user = student()
  const other = student()
  assert.equal(chinaDateISO(new Date('2027-04-02T16:30:00Z')), '2027-04-03')
  assert.equal(new Date(atCampus('2027-04-03', '09:00')).toISOString(), '2027-04-03T01:00:00.000Z')
  const first = expected(make(user, a, start)).booking
  assert.equal(make(other, a, start).code, 'SEAT_CONFLICT')
  assert.equal(make(user, b, start).code, 'USER_TIME_CONFLICT')
  assert.equal(svc.createBooking(user, { seatId: b.id, date: '2027-04-31', startTime: '10:00', endTime: '11:00' }, start).code, 'INVALID_DATE')
  assert.equal(svc.createBooking(user, { seatId: b.id, startTime: '10:80', endTime: '12:00' }, start).code, 'INVALID_TIME')
  expected(make(user, a, start, '11:00', '10:00'))
  expected(make(user, a, start, '12:00', '11:00'))
  assert.equal(make(user, b, start, '13:00', '12:00').code, 'DAILY_LIMIT')
  expected(svc.cancelBooking(user, first.id, start))
  expected(make(user, b, start, '13:00', '12:00'))
  assert.ok(!svc.penaltySummary(user.id, start).isBookingBanned)
})

test('only complete evidence of vacancy releases a no-show at 10 minutes and counts once', () => {
  const start = time(4, '09:00')
  const user = student()
  const booking = expected(make(user, c, start)).booking
  signal(c, 'vacant', start, 585)
  assert.equal(view(booking, delta(start, 599)).status, 'active')
  const first = emit(c, 'vacant', delta(start, 600), delta(start, 600), 'only-once')
  assert.equal(first.releasedBooking?.releaseReason, 'late')
  const duplicate = emit(c, 'vacant', delta(start, 600), delta(start, 650), 'only-once')
  assert.equal(duplicate.duplicate, true)
  assert.equal(emit(c, 'items_only', delta(start, 600), delta(start, 650), 'only-once').code, 'EVENT_ID_CONFLICT')
  assert.equal(svc.penaltySummary(user.id, delta(start, 650)).penaltyReleaseCount, 1)
})

test('items-only, a missing interval and an unknown frame do not become verified vacancy', () => {
  const start = time(5, '09:00')
  const withItems = expected(make(student(), d, start)).booking
  const withGap = expected(make(student(), e, start)).booking
  const withUnknown = expected(make(student(), f, start)).booking
  signal(d, 'items_only', start, 525)
  signal(d, 'vacant', start, 600, 540)
  signal(e, 'vacant', start, 120)
  signal(e, 'vacant', start, 600, 180)
  signal(f, 'vacant', start, 285)
  emit(f, 'unknown', delta(start, 300))
  signal(f, 'vacant', start, 600, 315)
  for (const booking of [withItems, withGap, withUnknown]) {
    const current = view(booking, delta(start, 600))
    assert.equal(current.status, 'active')
    assert.equal(current.penaltyApplied, false)
  }
  for (const booking of [withItems, withGap, withUnknown]) {
    const ended = view(booking, delta(start, 3600))
    assert.equal(ended.status, 'completed')
    assert.equal(ended.releaseReason, 'timeout')
    assert.equal(ended.penaltyApplied, false)
  }
})

test('attendance requires matching seat and observation; return resets only with presence; temporary leave never counts', () => {
  const start = time(6, '09:00')
  const user = student()
  const following = student()
  const booking = expected(make(user, g, start)).booking
  const follow = expected(make(following, g, start, '10:30', '10:00')).booking
  assert.equal(svc.actOnAttendance(user, booking.id, 'check-in', g.spaceCode, delta(start, -1)).code, 'ATTENDANCE_OUTSIDE_WINDOW')
  assert.equal(svc.actOnAttendance(user, booking.id, 'check-in', 'different-seat', start).code, 'SEAT_CODE_MISMATCH')
  const claim = expected(svc.actOnAttendance(user, booking.id, 'check-in', g.spaceCode, start)).booking
  assert.equal(claim.attendanceStatus, 'check_in_pending')
  emit(g, 'person_present', delta(start, 15))
  assert.equal(view(booking, delta(start, 15)).attendanceVerifiedAt, delta(start, 15).toISOString())
  expected(svc.actOnAttendance(user, booking.id, 'leave', undefined, delta(start, 20)))
  signal(g, 'items_only', start, 270, 30)
  expected(svc.actOnAttendance(user, booking.id, 'return', g.spaceCode, delta(start, 280)))
  assert.equal(view(booking, delta(start, 280)).attendanceStatus, 'away')
  emit(g, 'person_present', delta(start, 285))
  assert.equal(view(booking, delta(start, 285)).attendanceStatus, 'present')

  signal(g, 'items_only', start, 1185, 300)
  assert.equal(view(booking, delta(start, 1199)).status, 'active')
  const release = emit(g, 'items_only', delta(start, 1200))
  assert.equal(release.releasedBooking?.releaseReason, 'empty')
  assert.equal(release.releasedBooking?.penaltyApplied, false)
  assert.equal(svc.penaltySummary(user.id, delta(start, 1200)).penaltyReleaseCount, 0)

  const now = delta(start, 1200)
  const immediate = svc.seatViews(g.floor, g.area, { date: booking.date, startTime: '09:20', endTime: '09:45' }, now)
    .find((seat) => seat.id === g.id)
  assert.equal(immediate?.status, 'blocked')
  assert.equal(immediate?.holdReason, 'items_only')
  const future = svc.seatViews(g.floor, g.area, { date: booking.date, startTime: '09:21', endTime: '09:45' }, now)
    .find((seat) => seat.id === g.id)
  assert.equal(future?.status, 'free')
  assert.equal(svc.createBooking(following, { seatId: g.id, startTime: '09:20', endTime: '09:45' }, now).code, 'SEAT_NEEDS_CLEARANCE')
  assert.equal(svc.actOnAttendance(following, follow.id, 'check-in', g.spaceCode, delta(start, 3600)).code, 'SEAT_NEEDS_CLEARANCE')
  emit(g, 'unknown', delta(start, 3600))
  assert.equal(view(follow, delta(start, 3600)).clearanceRequired, true)
  emit(g, 'vacant', delta(start, 3615))
  assert.equal(view(follow, delta(start, 3615)).clearanceRequired, false)
  assert.equal(view(follow, delta(start, 3615)).actions.checkIn, true)
  assert.equal(view(follow, delta(start, 3615)).attendanceVerifiedAt, undefined)
})

test('a cancellation with remaining possessions holds the seat but charges nothing', () => {
  const start = time(7, '09:00')
  const user = student()
  const booking = expected(make(user, h, start)).booking
  emit(h, 'items_only', start)
  const cancelled = expected(svc.cancelBooking(user, booking.id, delta(start, 60))).booking
  assert.equal(cancelled.status, 'cancelled')
  assert.equal(cancelled.penaltyApplied, false)
  assert.equal(store.seatHold(h.id)?.reason, 'items_only')
  emit(h, 'person_present', delta(start, 75))
  emit(h, 'unknown', delta(start, 90))
  assert.equal(store.seatHold(h.id)?.bookingId, booking.id)
  emit(h, 'vacant', delta(start, 105))
  assert.equal(store.seatHold(h.id), null)
})

test('delayed capture cannot give the following reservation a prior reservation attendance record', () => {
  const start = time(8, '09:00')
  const old = expected(make(student(), i, start)).booking
  const next = expected(make(student(), i, start, '11:00', '10:00')).booking
  const delayed = emit(i, 'person_present', delta(start, 3595), delta(start, 3605))
  assert.equal(delayed.bookingId, null)
  assert.equal(view(old, delta(start, 3605)).status, 'completed')
  assert.equal(store.bookingEvidence(next.id), null)
  const nowInNext = emit(i, 'vacant', delta(start, 3610))
  assert.equal(nowInNext.bookingId, next.id)
  assert.equal(store.bookingEvidence(next.id)?.sawPerson, false)
  const outOfOrder = emit(i, 'person_present', delta(start, 3600), delta(start, 3615))
  assert.equal(outOfOrder.code, 'STALE_OBSERVATION')
  assert.equal(emit(i, 'person_present', delta(start, 3625), delta(start, 3620)).code, 'OBSERVATION_CLOCK')
})

test('rolling 7 days, pending appeal, operator verdict, and restoring eligibility', () => {
  const user = student()
  const first = time(9, '09:00')
  const second = time(10, '09:00')
  const one = expected(make(user, j, first)).booking
  signal(j, 'vacant', first, 600)
  const two = expected(make(user, j, second)).booking
  signal(j, 'vacant', second, 600)
  assert.equal(view(two, delta(second, 600)).penaltyApplied, true)
  const blocked = svc.penaltySummary(user.id, delta(second, 600))
  assert.equal(blocked.isBookingBanned, true)
  assert.equal(blocked.bookingRestrictionUntil, delta(first, 7 * 86400 + 600).toISOString())
  assert.equal(svc.penaltySummary(user.id, delta(first, 7 * 86400 + 600)).isBookingBanned, false)
  assert.equal(make(user, k, delta(second, 1200)).code, 'BOOKING_RESTRICTED')
  const appeal = expected(svc.requestReview(user, one.id, 'Test disagreement', delta(second, 610))).booking
  assert.equal(appeal.review?.kind, 'penalty_appeal')
  assert.equal(appeal.review?.status, 'pending')
  assert.equal(svc.penaltySummary(user.id, delta(second, 610)).isBookingBanned, true)
  const reversed = svc.decideReview(one.id, 'overturned', 'Test evidence reviewed', delta(second, 625))
  assert.equal(reversed.isBookingBanned, false)
  assert.equal(reversed.booking?.review?.status, 'overturned')
  assert.equal(reversed.booking?.penaltyApplied, false)
})

test('conflicting check-in goes to review, and the two dispositions have different effects', () => {
  const start = time(11, '09:00')
  const upheldStudent = student()
  const reversedStudent = student()
  const upheld = expected(make(upheldStudent, j, start)).booking
  const reversed = expected(make(reversedStudent, k, start)).booking
  expected(svc.actOnAttendance(upheldStudent, upheld.id, 'check-in', j.spaceCode, start))
  expected(svc.actOnAttendance(reversedStudent, reversed.id, 'check-in', k.spaceCode, start))
  signal(j, 'vacant', start, 600)
  signal(k, 'vacant', start, 600)
  const current = view(upheld, delta(start, 600))
  assert.equal(current.review?.kind, 'attendance_conflict')
  assert.equal(current.review?.status, 'pending')
  assert.equal(current.penaltyApplied, false)
  const upheldOutcome = svc.decideReview(upheld.id, 'upheld', 'Operator corroborated absence', delta(start, 615))
  assert.equal(upheldOutcome.booking?.status, 'released')
  assert.equal(upheldOutcome.booking?.releaseReason, 'late')
  assert.equal(upheldOutcome.booking?.penaltyApplied, true)
  const reversedOutcome = svc.decideReview(reversed.id, 'overturned', 'Operator corroborated attendance', delta(start, 615))
  assert.equal(reversedOutcome.booking?.status, 'active')
  assert.equal(reversedOutcome.booking?.penaltyApplied, false)
  assert.equal(view(reversed, delta(start, 3600)).penaltyApplied, false)
})

test('HTTP controls enforce sensor key, assigned seats, and separate demo/normal routes', async () => {
  const server = createApp().listen(0, '127.0.0.1')
  await new Promise<void>((resolve, reject) => server.once('listening', resolve).once('error', reject))
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const url = `http://127.0.0.1:${address.port}`
  const post = (endpoint: string, data: object, headers: Record<string, string> = {}) =>
    fetch(url + endpoint, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(data) })
  try {
    const reading = { eventId: 'http-current', sourceId: 'camera', seatId: a.id, state: 'unknown', timestamp: new Date().toISOString() }
    assert.equal((await post('/api/detections', reading)).status, 401)
    assert.equal((await post('/api/detections', { ...reading, seatId: c.id }, { 'x-labseat-sensor-key': 'test-sensor' })).status, 403)
    const sensor = { 'x-labseat-sensor-key': 'test-sensor' }
    assert.equal((await post('/api/demo/detections', reading, sensor)).status, 404)
    assert.equal((await post('/api/detections', { ...reading, bookingId: 'client-forged' }, sensor)).status, 400)
    assert.equal((await post('/api/detections', reading, sensor)).status, 200)
    assert.equal((await post('/api/detections', reading, sensor)).status, 200)
    const area = await fetch(`${url}/api/seats?floor=${a.floor}`).then((res) => res.json())
    assert.equal(area.seats.find((seat) => seat.id === a.id).monitoringState, 'online')
    assert.equal(area.seats.find((seat) => seat.id === b.id).monitoringState, 'offline')
    assert.equal(area.seats.find((seat) => seat.id === c.id).monitoringState, 'uncovered')
    const ops = await fetch(`${url}/api/operations`).then((res) => res.json())
    assert.deepEqual(ops, { monitoringEnabled: true, demoEnabled: true, replayEnabled: false, layoutSource: 'demo' })
    assert.equal((await fetch(`${url}/api/reviews/pending`)).status, 401)
    assert.equal((await fetch(`${url}/api/reviews/pending`, { headers: { 'x-labseat-review-key': 'test-review' } })).status, 200)
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})
