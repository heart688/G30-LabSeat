import type { BilingualText } from '../i18n'
import { ApiError } from './client'

export const seatLoadError: BilingualText = [
  '暂时无法加载座位，请重试。',
  'Could not load seats. Try refreshing.',
]

export function isSeatConflict(error: unknown) {
  return error instanceof ApiError && (error.code === 'SEAT_NEEDS_CLEARANCE' ||
    error.message === 'This seat is already booked for that time.')
}

const operationalErrors: Record<string, BilingualText> = {
  SEAT_CODE_MISMATCH: ['座位码和这条预约不匹配，请核对现场座位贴纸。', 'The code does not match this booking. Check the sticker at your seat.'],
  SEAT_NEEDS_CLEARANCE: ['现场座位仍有人员或物品。请选择其他座位或时段。', 'A person or belongings remain at the seat. Choose another seat or time.'],
  USER_TIME_CONFLICT: ['这个时段与已有预约重叠。请改选时间。', 'This overlaps another booking you have. Choose another time.'],
  ATTENDANCE_OUTSIDE_WINDOW: ['当前不在这条预约的签到或回座时段内。', 'This booking is outside its check-in or return window.'],
  ATTENDANCE_UNVERIFIED: ['当前使用状态无法完成此操作，请刷新后核对预约。', 'This action is unavailable for the current attendance state. Refresh the booking.'],
  REVIEW_UNAVAILABLE: ['这条预约目前无法申请复核。', 'This booking is not eligible for review now.'],
}

export function bookingErrorMessage(error: unknown, fallback: BilingualText): BilingualText {
  if (!(error instanceof ApiError)) return fallback
  const { message, status } = error
  if (status === 401) return ['登录已过期，请重新登录。', 'Your session expired. Sign in again.']
  if (error.code && operationalErrors[error.code]) return operationalErrors[error.code]
  if (isSeatConflict(error)) return ['这个座位刚被预约，请选择其他座位。', 'Someone just booked this seat. Choose another one.']
  if (message.startsWith('Booking locked:')) return ['缺席次数已达上限，暂时无法预约。', 'Booking is temporarily paused because you reached the no-show limit.']
  if (message.startsWith('Bookings are open from')) return ['请选择今天起七天内的日期。', 'Choose a date up to 7 days from today.']
  if (message.startsWith('You already have')) return ['该日期的有效预约已达上限。', 'You have reached the booking limit for this date.']
  if (message.startsWith('Max duration is')) return ['预约时长超过单次上限，请缩短时段。', 'This booking is too long. Choose a shorter time slot.']
  if (message.startsWith('Seat not found') || message === 'This seat is blocked.') return ['这个座位目前不可预约。', 'This seat is unavailable.']
  if (message.startsWith('Booking not found')) return ['未找到这条预约。', 'Booking not found.']
  if (message === 'Booking is already closed.') return ['这条预约已结束，状态已更新。', 'This booking has already ended. Its status has been updated.']
  if (message === 'That start time has already passed.') return ['开始时间已过，请重新选择时段。', 'The start time has passed. Choose a new time slot.']
  if (message === 'End time must be after start time.') return ['结束时间须晚于开始时间。', 'End time must be after start time.']
  return fallback
}
