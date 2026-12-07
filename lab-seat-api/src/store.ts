import { randomUUID } from 'node:crypto'
import { getDb } from './db/index.js'
import type {
  Booking, BookingEvidence, BookingReview, BookingStatus, FloorId, Observation, ReleaseReason,
  ReviewDecision, ReviewKind, SeatHold, User,
} from './types.js'

type BookingRow = {
  id: string
  seat_id: string
  seat_label: string
  floor: string
  area: string
  user_id: string
  date: string
  start_time: string
  end_time: string
  status: string
  release_reason: string | null
  created_at: string
  released_at: string | null
  checked_in_at: string | null
  attendance_verified_at: string | null
  away_requested_at: string | null
  returned_at: string | null
  demonstration: number | null
}

type ObservationRow = {
  event_id: string
  source_id: string
  seat_id: string
  state: Observation['state']
  observed_at: string
  booking_id: string | null
}

type EvidenceRow = {
  booking_id: string
  source_id: string | null
  state: Observation['state']
  observed_at: string
  absence_since: string | null
  vacancy_since: string | null
  saw_person: 0 | 1
}

type HoldRow = {
  seat_id: string
  booking_id: string | null
  reason: SeatHold['reason']
  since: string
}

type ReviewRow = {
  kind: ReviewKind
  status: BookingReview['status']
  requested_at: string
  resolved_at: string | null
  note: string | null
}

function rowToBooking(row: BookingRow): Booking {
  const booking: Booking = {
    id: row.id,
    seatId: row.seat_id,
    seatLabel: row.seat_label,
    floor: row.floor as FloorId,
    area: row.area,
    userId: row.user_id,
    date: row.date,
    startTime: row.start_time,
    endTime: row.end_time,
    status: row.status as BookingStatus,
    releaseReason: row.release_reason as ReleaseReason,
    createdAt: row.created_at,
  }
  if (row.released_at) booking.releasedAt = row.released_at
  if (row.checked_in_at) booking.checkedInAt = row.checked_in_at
  if (row.attendance_verified_at) booking.attendanceVerifiedAt = row.attendance_verified_at
  if (row.away_requested_at) booking.awayRequestedAt = row.away_requested_at
  if (row.returned_at) booking.returnedAt = row.returned_at
  if (row.demonstration) booking.demonstration = true
  return booking
}

function rowToObservation(row: ObservationRow): Observation {
  return {
    eventId: row.event_id,
    seatId: row.seat_id,
    sourceId: row.source_id,
    state: row.state,
    timestamp: row.observed_at,
    bookingId: row.booking_id,
  }
}

function rowToHold(row: HoldRow): SeatHold {
  return { seatId: row.seat_id, bookingId: row.booking_id, reason: row.reason, since: row.since }
}

export const store = {
  upsertUser(studentId: string, name: string): User {
    const db = getDb()
    const existing = db
      .prepare('SELECT id, student_id, name FROM users WHERE student_id = ?')
      .get(studentId) as { id: string; student_id: string; name: string } | undefined

    let userId: string
    if (existing) {
      userId = existing.id
      db.prepare('UPDATE users SET name = ? WHERE id = ?').run(name || existing.name, userId)
    } else {
      userId = `user-${studentId}`
      db.prepare('INSERT INTO users (id, student_id, name) VALUES (?, ?, ?)').run(
        userId,
        studentId,
        name || 'Student',
      )
    }

    const token = randomUUID()
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId)
    db.prepare('INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)').run(
      token,
      userId,
      new Date().toISOString(),
    )

    const row = db
      .prepare('SELECT id, student_id, name FROM users WHERE id = ?')
      .get(userId) as { id: string; student_id: string; name: string }

    return {
      id: row.id,
      studentId: row.student_id,
      name: row.name,
      token,
    }
  },

  userByToken(token?: string | null): User | null {
    if (!token) return null
    const db = getDb()
    const row = db
      .prepare(
        `SELECT u.id, u.student_id, u.name, s.token
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token = ?`,
      )
      .get(token) as { id: string; student_id: string; name: string; token: string } | undefined

    if (!row) return null
    return {
      id: row.id,
      studentId: row.student_id,
      name: row.name,
      token: row.token,
    }
  },

  listBookings(): Booking[] {
    const rows = getDb().prepare('SELECT * FROM bookings ORDER BY created_at DESC').all() as BookingRow[]
    return rows.map(rowToBooking)
  },

  bookingsByUser(userId: string): Booking[] {
    const rows = getDb()
      .prepare('SELECT * FROM bookings WHERE user_id = ? ORDER BY created_at DESC')
      .all(userId) as BookingRow[]
    return rows.map(rowToBooking)
  },

  bookingById(id: string): Booking | null {
    const row = getDb().prepare('SELECT * FROM bookings WHERE id = ?').get(id) as BookingRow | undefined
    return row ? rowToBooking(row) : null
  },

  activeBookings(): Booking[] {
    const rows = getDb()
      .prepare(`SELECT * FROM bookings WHERE status IN ('upcoming', 'active')`)
      .all() as BookingRow[]
    return rows.map(rowToBooking)
  },

  insertBooking(booking: Booking) {
    getDb()
      .prepare(
        `INSERT INTO bookings (
          id, seat_id, seat_label, floor, area, user_id, date, start_time, end_time,
          status, release_reason, created_at, released_at, demonstration
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        booking.id,
        booking.seatId,
        booking.seatLabel,
        booking.floor,
        booking.area,
        booking.userId,
        booking.date,
        booking.startTime,
        booking.endTime,
        booking.status,
        booking.releaseReason,
        booking.createdAt,
        booking.releasedAt ?? null,
        booking.demonstration ? 1 : null,
      )
  },

  updateBooking(booking: Booking) {
    getDb()
      .prepare(
        `UPDATE bookings SET
           status = ?, release_reason = ?, released_at = ?, checked_in_at = ?,
           attendance_verified_at = ?, away_requested_at = ?, returned_at = ?, demonstration = ?
         WHERE id = ?`,
      )
      .run(
        booking.status, booking.releaseReason, booking.releasedAt ?? null,
        booking.checkedInAt ?? null, booking.attendanceVerifiedAt ?? null,
        booking.awayRequestedAt ?? null, booking.returnedAt ?? null,
        booking.demonstration ? 1 : null, booking.id,
      )
  },

  currentBookingForSeat(seatId: string, date: string, time: string, observedAt: string): Booking | null {
    const row = getDb().prepare(
      `SELECT * FROM bookings
       WHERE seat_id = ? AND date = ? AND start_time <= ? AND end_time > ?
         AND created_at <= ? AND status IN ('upcoming', 'active')
       ORDER BY start_time DESC LIMIT 1`,
    ).get(seatId, date, time, time, observedAt) as BookingRow | undefined
    return row ? rowToBooking(row) : null
  },

  addVerifiedPenalty(booking: Booking, verifiedAt: string) {
    getDb()
      .prepare(
        `INSERT OR IGNORE INTO verified_penalties (booking_id, user_id, reason, verified_at)
         VALUES (?, ?, 'late', ?)`,
      )
      .run(booking.id, booking.userId, verifiedAt)
  },

  hasVerifiedPenalty(bookingId: string): boolean {
    return Boolean(getDb()
      .prepare("SELECT 1 FROM verified_penalties WHERE booking_id = ? AND reason = 'late' AND overturned_at IS NULL")
      .get(bookingId))
  },

  verifiedPenaltyTimestamps(userId: string, since: string, until: string): string[] {
    const rows = getDb().prepare(
      `SELECT verified_at FROM verified_penalties WHERE user_id = ? AND overturned_at IS NULL
         AND reason = 'late' AND verified_at > ? AND verified_at <= ? ORDER BY verified_at DESC`,
    ).all(userId, since, until) as { verified_at: string }[]
    return rows.map((row) => row.verified_at)
  },

  overturnPenalty(bookingId: string, now: string) {
    getDb().prepare(
      'UPDATE verified_penalties SET overturned_at = ? WHERE booking_id = ? AND overturned_at IS NULL',
    ).run(now, bookingId)
  },

  observationById(eventId: string): Observation | null {
    const row = getDb().prepare('SELECT * FROM observations WHERE event_id = ?')
      .get(eventId) as ObservationRow | undefined
    return row ? rowToObservation(row) : null
  },

  latestObservation(seatId: string): Observation | null {
    const row = getDb().prepare(
      'SELECT o.* FROM latest_observations l JOIN observations o ON o.event_id = l.event_id WHERE l.seat_id = ?',
    )
      .get(seatId) as ObservationRow | undefined
    return row ? rowToObservation(row) : null
  },

  latestObservations(): Map<string, Observation> {
    const rows = getDb().prepare(
      'SELECT o.* FROM latest_observations l JOIN observations o ON o.event_id = l.event_id',
    ).all() as ObservationRow[]
    return new Map(rows.map((row) => [row.seat_id, rowToObservation(row)]))
  },

  insertObservation(observation: Observation) {
    getDb().prepare(
      `INSERT INTO observations (event_id, seat_id, source_id, state, observed_at, booking_id)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(observation.eventId, observation.seatId, observation.sourceId, observation.state,
      observation.timestamp, observation.bookingId)
    getDb().prepare(
      `INSERT INTO latest_observations (seat_id, event_id) VALUES (?, ?)
       ON CONFLICT(seat_id) DO UPDATE SET event_id = excluded.event_id`,
    ).run(observation.seatId, observation.eventId)
  },

  bookingEvidence(bookingId: string): BookingEvidence | null {
    const row = getDb().prepare('SELECT * FROM booking_evidence WHERE booking_id = ?')
      .get(bookingId) as EvidenceRow | undefined
    if (!row) return null
    return {
      bookingId, sourceId: row.source_id, state: row.state, observedAt: row.observed_at,
      absenceSince: row.absence_since, vacancySince: row.vacancy_since, sawPerson: Boolean(row.saw_person),
    }
  },

  saveBookingEvidence(evidence: BookingEvidence) {
    getDb().prepare(
      `INSERT INTO booking_evidence (booking_id, source_id, state, observed_at, absence_since, vacancy_since, saw_person)
       VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(booking_id) DO UPDATE SET state = excluded.state, source_id = excluded.source_id,
         observed_at = excluded.observed_at, absence_since = excluded.absence_since,
         vacancy_since = excluded.vacancy_since, saw_person = excluded.saw_person`,
    ).run(evidence.bookingId, evidence.sourceId, evidence.state, evidence.observedAt, evidence.absenceSince,
      evidence.vacancySince, evidence.sawPerson ? 1 : 0)
  },

  seatHold(seatId: string): SeatHold | null {
    const row = getDb().prepare('SELECT * FROM seat_holds WHERE seat_id = ?')
      .get(seatId) as HoldRow | undefined
    return row ? rowToHold(row) : null
  },

  seatHolds(): Map<string, SeatHold> {
    const rows = getDb().prepare('SELECT * FROM seat_holds').all() as HoldRow[]
    return new Map(rows.map((row) => [row.seat_id, rowToHold(row)]))
  },

  saveSeatHold(hold: SeatHold) {
    getDb().prepare(
      `INSERT INTO seat_holds (seat_id, booking_id, reason, since)
       VALUES (?, ?, ?, ?) ON CONFLICT(seat_id) DO UPDATE SET booking_id = excluded.booking_id,
         reason = excluded.reason, since = excluded.since`,
    ).run(hold.seatId, hold.bookingId, hold.reason, hold.since)
  },

  clearSeatHold(seatId: string, now?: string, note?: string) {
    getDb().prepare('DELETE FROM seat_holds WHERE seat_id = ?').run(seatId)
    if (now && note) {
      getDb().prepare('INSERT INTO seat_clearances (id, seat_id, note, cleared_at) VALUES (?, ?, ?, ?)')
        .run(randomUUID(), seatId, note, now)
    }
  },

  latestClearance(seatId: string): string | null {
    const row = getDb().prepare('SELECT MAX(cleared_at) AS cleared_at FROM seat_clearances WHERE seat_id = ?')
      .get(seatId) as { cleared_at: string | null }
    return row.cleared_at
  },

  bookingReview(bookingId: string): BookingReview | null {
    const row = getDb().prepare('SELECT kind, status, requested_at, resolved_at, note FROM booking_reviews WHERE booking_id = ?')
      .get(bookingId) as ReviewRow | undefined
    if (!row) return null
    return {
      kind: row.kind, status: row.status, requestedAt: row.requested_at,
      ...(row.resolved_at ? { resolvedAt: row.resolved_at } : {}),
      ...(row.note ? { note: row.note } : {}),
    }
  },

  queueReview(bookingId: string, kind: ReviewKind, message: string, now: string) {
    getDb().prepare(
      "INSERT OR IGNORE INTO booking_reviews (booking_id, kind, message, status, requested_at) VALUES (?, ?, ?, 'pending', ?)",
    ).run(bookingId, kind, message, now)
  },

  resolveReview(bookingId: string, decision: ReviewDecision, note: string, now: string): boolean {
    return Boolean(getDb().prepare(
      "UPDATE booking_reviews SET status = ?, note = ?, resolved_at = ? WHERE booking_id = ? AND status = 'pending'",
    ).run(decision, note, now, bookingId).changes)
  },

  pendingReviews() {
    return getDb().prepare(
      "SELECT booking_id AS bookingId, kind, message, requested_at AS requestedAt FROM booking_reviews WHERE status = 'pending' ORDER BY requested_at",
    ).all() as { bookingId: string; kind: ReviewKind; message: string; requestedAt: string }[]
  },
}
