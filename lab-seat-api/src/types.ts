export type SeatStatus = 'free' | 'booked' | 'in_use' | 'blocked' | 'preview'
export type BookingStatus = 'upcoming' | 'active' | 'released' | 'cancelled' | 'completed'
export type ReleaseReason = 'late' | 'empty' | 'timeout' | 'manual' | null
export type FloorId = '4F' | '5F'
export type ObservationState = 'person_present' | 'items_only' | 'vacant' | 'unknown'
export type HoldReason = Extract<ObservationState, 'items_only' | 'person_present'>
export type AttendanceStatus = 'awaiting_check_in' | 'check_in_pending' | 'present' | 'away' | 'unverified'
export type ReviewDecision = 'upheld' | 'overturned'
export type ReviewKind = 'penalty_appeal' | 'attendance_conflict'
export type MonitoringState = 'uncovered' | 'offline' | 'online'

export interface User {
  id: string
  name: string
  studentId: string
  token: string
}

export interface SeatRecord {
  id: string
  spaceId: string
  spaceCode: string
  spaceName: string
  floor: FloorId
  area: string
  label: string
  x: number
  y: number
  blocked: boolean
}

export interface Booking {
  id: string
  seatId: string
  seatLabel: string
  floor: FloorId
  area: string
  userId: string
  date: string
  startTime: string
  endTime: string
  status: BookingStatus
  releaseReason: ReleaseReason
  createdAt: string
  releasedAt?: string
  checkedInAt?: string
  attendanceVerifiedAt?: string
  awayRequestedAt?: string
  returnedAt?: string
  demonstration?: boolean
}

export interface BookingReview {
  kind: ReviewKind
  status: 'pending' | ReviewDecision
  requestedAt: string
  resolvedAt?: string
  note?: string
}

export interface BookingView extends Booking {
  seatCode?: string
  seatName?: string
  attendanceStatus: AttendanceStatus
  awaySince?: string
  review?: BookingReview
  penaltyApplied: boolean
  clearanceRequired: boolean
  actions: {
    checkIn: boolean
    leave: boolean
    return: boolean
    review: boolean
    cancel: boolean
  }
}

export interface Observation {
  eventId: string
  sourceId: string
  seatId: string
  state: ObservationState
  timestamp: string
  bookingId: string | null
}

export interface BookingEvidence {
  bookingId: string
  sourceId: string | null
  state: ObservationState
  observedAt: string
  absenceSince: string | null
  vacancySince: string | null
  sawPerson: boolean
}

export interface SeatHold {
  seatId: string
  bookingId: string | null
  reason: HoldReason
  since: string
}

export interface LabRules {
  maxBookingsPerDay: number
  maxDurationMinutes: number
  graceMinutes: number
  emptyReleaseMinutes: number
  penaltyReleasesPerWeek: number
  penaltyWindowDays: number
}

export interface SeatView extends SeatRecord {
  status: SeatStatus
  bookingId?: string
  observationState: ObservationState
  monitoringState: MonitoringState
  observedAt?: string
  holdReason?: HoldReason
}
