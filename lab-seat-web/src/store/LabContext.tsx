import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { bookingErrorMessage, isSeatConflict, seatLoadError } from '../api/bookingErrors'
import { api, ApiError, type BookingUpdate } from '../api/client'
import { RULES as LOCAL_RULES } from '../data/lab'
import type { BilingualText } from '../i18n'
import type { Booking, FloorId, LabRules, Operations, Seat, User } from '../types'

type CreateBookingResult = { booking: Booking } | { error: BilingualText; seatConflict: boolean }
type DemoReleaseReason = 'empty' | 'late' | 'timeout'

interface LabContextValue {
  user: User | null
  seats: Seat[]
  bookings: Booking[]
  bookingsLoading: boolean
  bookingsError: BilingualText | null
  sessionLoading: boolean
  toast: BilingualText | null
  floor: FloorId
  area: string
  rules: LabRules
  operations: Operations | null
  loading: boolean
  setFloor: (f: FloorId) => void
  setArea: (a: string) => void
  login: (studentId: string, name: string) => Promise<void>
  logout: () => void
  clearToast: () => void
  createBooking: (
    seatId: string,
    startTime: string,
    endTime: string,
    date: string,
  ) => Promise<CreateBookingResult>
  cancelBooking: (bookingId: string) => Promise<BilingualText | null>
  updateBooking: (bookingId: string, update: BookingUpdate) => Promise<BilingualText | null>
  simulateRelease: (bookingId: string, reason: DemoReleaseReason) => Promise<BilingualText | null>
  myBookingsTodayCount: number
  penaltyReleaseCount: number
  isBookingBanned: boolean
  bookingRestrictionUntil?: string
  visibleSeats: Seat[]
  refresh: () => Promise<void>
  refreshBookings: () => Promise<void>
}

const LabContext = createContext<LabContextValue | null>(null)

export function LabProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem('labseat_token'))
  const [user, setUser] = useState<User | null>(null)
  const [seats, setSeats] = useState<Seat[]>([])
  const [bookings, setBookings] = useState<Booking[]>([])
  const [bookingsLoading, setBookingsLoading] = useState(Boolean(token))
  const [bookingsError, setBookingsError] = useState<BilingualText | null>(null)
  const [sessionLoading, setSessionLoading] = useState(Boolean(token))
  const [toast, setToast] = useState<BilingualText | null>(null)
  const [floor, setFloorState] = useState<FloorId>('4F')
  const [area, setArea] = useState('B')
  const [rules, setRules] = useState<LabRules>(LOCAL_RULES)
  const [operations, setOperations] = useState<Operations | null>(null)
  const [penaltyReleaseCount, setPenaltyReleaseCount] = useState(0)
  const [isBookingBanned, setIsBookingBanned] = useState(false)
  const [bookingRestrictionUntil, setBookingRestrictionUntil] = useState<string>()
  const [myBookingsTodayCount, setMyBookingsTodayCount] = useState(0)
  const [loading, setLoading] = useState(false)
  const currentToken = useRef(token)
  const bookingsRequest = useRef(0)
  const seatsRequest = useRef(0)
  const toastTimer = useRef<number | undefined>(undefined)

  const showToast = useCallback((message: BilingualText) => {
    setToast(message)
    window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(null), 3200)
  }, [])

  const logout = useCallback(() => {
    localStorage.removeItem('labseat_token')
    currentToken.current = null
    setToken(null)
    setUser(null)
    setBookings([])
    setBookingsLoading(false)
    setBookingsError(null)
    setSessionLoading(false)
    setPenaltyReleaseCount(0)
    setIsBookingBanned(false)
    setBookingRestrictionUntil(undefined)
    setMyBookingsTodayCount(0)
    setToast(null)
  }, [])

  const refreshBookings = useCallback(async () => {
    if (!token) return
    const requestId = ++bookingsRequest.current
    setBookingsLoading(true)
    setBookingsError(null)
    const [account, records] = await Promise.allSettled([api.me(token), api.myBookings(token)])
    if (currentToken.current !== token || requestId !== bookingsRequest.current) return

    setSessionLoading(false)
    setBookingsLoading(false)
    if (account.status === 'fulfilled') {
      const me = account.value
      setUser(me.user)
      setRules(me.rules)
      setPenaltyReleaseCount(me.penaltyReleaseCount)
      setIsBookingBanned(me.isBookingBanned)
      setBookingRestrictionUntil(me.bookingRestrictionUntil)
      setMyBookingsTodayCount(me.myBookingsTodayCount)
    }
    if (records.status === 'fulfilled') setBookings(records.value.bookings)

    const failure = account.status === 'rejected' ? account.reason
      : records.status === 'rejected' ? records.reason : null
    if (failure instanceof ApiError && failure.status === 401) {
      logout()
      return
    }
    if (failure) setBookingsError(bookingErrorMessage(failure, ['暂时无法刷新预约，请重试。', 'Could not refresh bookings. Try again.']))
  }, [logout, token])

  const refreshSeats = useCallback(async () => {
    const requestId = ++seatsRequest.current
    setLoading(true)
    try {
      const { seats: next } = await api.seats(floor, area)
      if (requestId === seatsRequest.current) setSeats(next)
    } catch (error) {
      if (requestId === seatsRequest.current) {
        showToast(bookingErrorMessage(error, seatLoadError))
      }
    } finally {
      if (requestId === seatsRequest.current) setLoading(false)
    }
  }, [area, floor, showToast])

  const refresh = useCallback(async () => {
    await Promise.all([refreshSeats(), refreshBookings()])
  }, [refreshBookings, refreshSeats])

  useEffect(() => {
    void refreshSeats()
  }, [refreshSeats])

  useEffect(() => {
    void refreshBookings()
  }, [refreshBookings])

  useEffect(() => {
    let mounted = true
    void api.operations().then((settings) => {
      if (mounted) setOperations(settings)
    }).catch(() => undefined)
    return () => { mounted = false }
  }, [])

  useEffect(() => () => window.clearTimeout(toastTimer.current), [])

  const setFloor = useCallback((nextFloor: FloorId) => {
    if (nextFloor === floor) return
    setFloorState(nextFloor)
    setArea(nextFloor === '4F' ? 'B' : 'A')
  }, [floor])

  const login = useCallback(async (studentId: string, name: string) => {
    setLoading(true)
    try {
      const res = await api.login(studentId, name)
      localStorage.setItem('labseat_token', res.token)
      currentToken.current = res.token
      setToken(res.token)
      setUser(res.user)
      setRules(res.rules)
      setPenaltyReleaseCount(res.penaltyReleaseCount)
      setIsBookingBanned(res.isBookingBanned)
      setBookingRestrictionUntil(res.bookingRestrictionUntil)
      setSessionLoading(false)
      setBookingsLoading(true)
      setBookings([])
      setFloorState('4F')
      setArea('B')
      showToast([`欢迎，${res.user.name}`, `Welcome, ${res.user.name}`])
    } finally {
      setLoading(false)
    }
  }, [showToast])

  const saveBooking = useCallback((booking: Booking) => {
    setBookings((previous) => [booking, ...previous.filter((item) => item.id !== booking.id)])
    void refreshBookings()
  }, [refreshBookings])

  const createBooking = useCallback(async (
    seatId: string,
    startTime: string,
    endTime: string,
    date: string,
  ): Promise<CreateBookingResult> => {
    if (!token) return { error: ['请先登录。', 'Sign in to continue.'], seatConflict: false }
    try {
      const { booking } = await api.createBooking(token, { seatId, startTime, endTime, date })
      if (currentToken.current === token) {
        saveBooking(booking)
        showToast(['预约成功', 'Booking confirmed'])
      }
      return { booking }
    } catch (error) {
      void refreshBookings()
      return { error: bookingErrorMessage(error, ['预约失败，请稍后重试。', 'Could not book this seat. Try again.']), seatConflict: isSeatConflict(error) }
    }
  }, [refreshBookings, saveBooking, showToast, token])

  const cancelBooking = useCallback(async (bookingId: string): Promise<BilingualText | null> => {
    if (!token) return ['请先登录。', 'Sign in to continue.']
    try {
      const { booking } = await api.cancelBooking(token, bookingId)
      if (currentToken.current === token) {
        saveBooking(booking)
        showToast(['预约已结束', 'Booking ended'])
      }
      return null
    } catch (error) {
      void refreshBookings()
      return bookingErrorMessage(error, ['操作失败，请刷新后重试。', 'Could not update the booking. Refresh and try again.'])
    }
  }, [refreshBookings, saveBooking, showToast, token])

  const updateBooking = useCallback(async (bookingId: string, update: BookingUpdate): Promise<BilingualText | null> => {
    if (!token) return ['请先登录。', 'Sign in to continue.']
    try {
      const { booking } = await api.updateBooking(token, bookingId, update)
      if (currentToken.current === token) saveBooking(booking)
      return null
    } catch (error) {
      void refreshBookings()
      return bookingErrorMessage(error, ['操作失败，请刷新后重试。', 'Could not update the booking. Refresh and try again.'])
    }
  }, [refreshBookings, saveBooking, token])

  const simulateRelease = useCallback(async (bookingId: string, reason: DemoReleaseReason): Promise<BilingualText | null> => {
    if (!token) return ['请先登录。', 'Sign in to continue.']
    try {
      const result = await api.releaseBooking(token, bookingId, reason)
      if (currentToken.current === token) {
        saveBooking(result.booking)
        showToast(['演示释放已记录', 'Simulated release recorded'])
      }
      return null
    } catch (error) {
      void refreshBookings()
      return bookingErrorMessage(error, ['演示释放失败，请刷新后重试。', 'Could not simulate the release. Refresh and try again.'])
    }
  }, [refreshBookings, saveBooking, showToast, token])

  const visibleSeats = useMemo(() => seats.filter((seat) =>
    seat.floor === floor && (area === 'ALL' || seat.area === area),
  ), [area, floor, seats])

  const value = useMemo(() => ({
    user,
    seats,
    bookings,
    bookingsLoading,
    bookingsError,
    sessionLoading,
    toast,
    floor,
    area,
    rules,
    operations,
    loading,
    setFloor,
    setArea,
    login,
    logout,
    clearToast: () => setToast(null),
    createBooking,
    cancelBooking,
    updateBooking,
    simulateRelease,
    myBookingsTodayCount,
    penaltyReleaseCount,
    isBookingBanned,
    bookingRestrictionUntil,
    visibleSeats,
    refresh,
    refreshBookings,
  }), [
    user, seats, bookings, bookingsLoading, bookingsError, sessionLoading, toast, floor, area,
    rules, operations, loading, setFloor, login, logout, createBooking, cancelBooking, updateBooking, simulateRelease,
    myBookingsTodayCount, penaltyReleaseCount, isBookingBanned, bookingRestrictionUntil, visibleSeats, refresh, refreshBookings,
  ])

  return <LabContext.Provider value={value}>{children}</LabContext.Provider>
}

export function useLab() {
  const ctx = useContext(LabContext)
  if (!ctx) throw new Error('useLab must be used inside LabProvider')
  return ctx
}
