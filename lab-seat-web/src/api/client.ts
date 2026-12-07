import type { Booking, FloorId, LabRules, Operations, Seat, User } from '../types'

export type BookingUpdate =
  | { type: 'check-in' | 'return'; seatCode: string }
  | { type: 'leave' }
  | { type: 'review'; message?: string }

// Empty default: same-origin /api via Vite proxy or nginx. Override with VITE_API_BASE for direct API.
const API_BASE = import.meta.env.VITE_API_BASE ?? ''

export class ApiError extends Error {
  status: number
  code?: string

  constructor(message: string, status: number, code?: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
  }
}

async function request<T>(path: string, init: RequestInit = {}, token?: string | null): Promise<T> {
  const headers = new Headers(init.headers)
  if (!headers.has('Content-Type') && init.body) headers.set('Content-Type', 'application/json')
  if (token) headers.set('Authorization', `Bearer ${token}`)

  const res = await fetch(`${API_BASE}${path}`, { cache: 'no-store', ...init, headers })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const msg =
      typeof data.error === 'string'
        ? data.error
        : data.error
          ? JSON.stringify(data.error)
          : res.statusText
    throw new ApiError(msg, res.status, typeof data.code === 'string' ? data.code : undefined)
  }
  return data as T
}

export const api = {
  health: () => request<{ ok: boolean; seats: number }>('/health'),
  operations: () => request<Operations>('/api/operations'),

  login: (studentId: string, name: string) =>
    request<{
      token: string
      user: User
      penaltyReleaseCount: number
      isBookingBanned: boolean
      bookingRestrictionUntil?: string
      rules: LabRules
    }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ studentId, name }),
    }),

  me: (token: string) =>
    request<{
      user: User
      rules: LabRules
      penaltyReleaseCount: number
      isBookingBanned: boolean
      myBookingsTodayCount: number
      bookingRestrictionUntil?: string
    }>('/api/me', {}, token),

  seats: (
    floor: FloorId,
    area: string,
    window?: { date: string; startTime: string; endTime: string },
    signal?: AbortSignal,
  ) => {
    const params = new URLSearchParams({ floor, area })
    if (window) {
      params.set('date', window.date)
      params.set('startTime', window.startTime)
      params.set('endTime', window.endTime)
    }
    return request<{ seats: Seat[] }>(`/api/seats?${params.toString()}`, { signal })
  },

  areas: (floor: FloorId) =>
    request<{ areas: { floor: FloorId; area: string; label: string; count: number }[] }>(
      `/api/seats/areas?floor=${floor}`,
    ),

  seatAvailability: (seatId: string, date?: string) =>
    request<{
      seatId: string
      date: string
      seatLabel: string
      spaceCode: string
      spaceName: string
      busy: { startTime: string; endTime: string; status: string }[]
      slots: { startTime: string; endTime: string }[]
      observationState?: Seat['observationState']
      monitoringState?: Seat['monitoringState']
      observedAt?: Seat['observedAt']
      holdReason?: Seat['holdReason']
    }>(`/api/seats/${encodeURIComponent(seatId)}/availability${date ? `?date=${date}` : ''}`),

  myBookings: (token: string) =>
    request<{ bookings: Booking[] }>('/api/bookings/mine', {}, token),

  createBooking: (
    token: string,
    body: { seatId: string; startTime: string; endTime: string; date?: string },
  ) =>
    request<{ booking: Booking }>(
      '/api/bookings',
      { method: 'POST', body: JSON.stringify(body) },
      token,
    ),

  cancelBooking: (token: string, id: string) =>
    request<{ booking: Booking }>(
      `/api/bookings/${id}/cancel`,
      { method: 'POST' },
      token,
    ),

  updateBooking: (token: string, id: string, { type, ...body }: BookingUpdate) =>
    request<{ booking: Booking }>(
      `/api/bookings/${encodeURIComponent(id)}/${type}`,
      { method: 'POST', body: JSON.stringify(body) },
      token,
    ),

  releaseBooking: (token: string, id: string, reason: 'late' | 'empty' | 'timeout') =>
    request<{ booking: Booking; penaltyCount: number }>(
      `/api/demo/bookings/${encodeURIComponent(id)}/release`,
      { method: 'POST', body: JSON.stringify({ reason }) },
      token,
    ),
}
