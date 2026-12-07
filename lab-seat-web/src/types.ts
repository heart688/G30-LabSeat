export type SeatStatus = 'free' | 'booked' | 'in_use' | 'blocked' | 'preview'
export type BookingStatus = 'upcoming' | 'active' | 'released' | 'cancelled' | 'completed'
export type ReleaseReason = 'late' | 'empty' | 'timeout' | 'manual' | null
export type FloorId = '4F' | '5F'
export type ObservationState = 'person_present' | 'items_only' | 'vacant' | 'unknown'
export type AttendanceStatus = 'awaiting_check_in' | 'check_in_pending' | 'present' | 'away' | 'unverified'
export type BookingAction = 'checkIn' | 'leave' | 'return' | 'review' | 'cancel'

export interface Operations {
  monitoringEnabled: boolean
  demoEnabled: boolean
  replayEnabled?: boolean
  layoutSource?: 'demo' | 'custom'
}

export interface User {
  id: string
  name: string
  studentId: string
}

export interface Seat {
  id: string
  spaceId: string
  spaceCode: string
  spaceName: string
  floor: FloorId
  /** Area letter from the seat code, e.g. K / B / A */
  area: string
  label: string
  x: number
  y: number
  status: SeatStatus
  bookingId?: string
  observationState?: ObservationState
  monitoringState?: 'uncovered' | 'offline' | 'online'
  observedAt?: string
  holdReason?: 'items_only' | 'person_present'
}

export interface Booking {
  id: string
  seatId: string
  seatLabel: string
  seatCode?: string
  seatName?: string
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
  attendanceStatus?: AttendanceStatus
  checkedInAt?: string
  attendanceVerifiedAt?: string
  awaySince?: string
  penaltyApplied?: boolean
  clearanceRequired?: boolean
  actions?: Record<BookingAction, boolean>
  review?: {
    kind?: 'penalty_appeal' | 'attendance_conflict'
    status: 'pending' | 'upheld' | 'overturned'
    requestedAt: string
    resolvedAt?: string
    note?: string
  }
}

export interface LabRules {
  maxBookingsPerDay: number
  maxDurationMinutes: number
  graceMinutes: number
  emptyReleaseMinutes: number
  penaltyReleasesPerWeek: number
  penaltyWindowDays: number
}

export interface AreaMeta {
  floor: FloorId
  area: string
  label: string
  count: number
}
