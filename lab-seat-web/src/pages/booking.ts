import type { Language } from '../i18n'
import type { Booking, FloorId } from '../types'

const campusDateFormat = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' })
const campusTimeFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Shanghai',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})
const dateOptions: Intl.DateTimeFormatOptions = {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: 'long',
  day: 'numeric',
  weekday: 'short',
}
const timestampOptions: Intl.DateTimeFormatOptions = {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
}
const dates = {
  zh: new Intl.DateTimeFormat('zh-CN', dateOptions),
  en: new Intl.DateTimeFormat('en-GB', { ...dateOptions, month: 'short' }),
}
const timestamps = {
  zh: new Intl.DateTimeFormat('zh-CN', timestampOptions),
  en: new Intl.DateTimeFormat('en-GB', timestampOptions),
}

export const QUICK_TIMES = [8, 10, 12, 14, 16, 18, 20].map((hour) => ({
  startTime: `${String(hour).padStart(2, '0')}:00`,
  endTime: `${String(hour + 2).padStart(2, '0')}:00`,
}))

export function campusDateISO(now = new Date()) {
  const parts = Object.fromEntries(campusDateFormat.formatToParts(now).map(({ type, value }) => [type, value]))
  return `${parts.year}-${parts.month}-${parts.day}`
}

export function campusTimeHM(now = new Date()) {
  return campusTimeFormat.format(now)
}

export function dateAfterDays(date: string, days: number) {
  const next = new Date(`${date}T00:00:00Z`)
  next.setUTCDate(next.getUTCDate() + days)
  return next.toISOString().slice(0, 10)
}

export function dateLabel(date: string, language: Language = 'zh') {
  return dates[language].format(new Date(`${date}T00:00:00+08:00`))
}

export function timestampLabel(timestamp: string, language: Language) {
  return timestamps[language].format(new Date(timestamp))
}

export function floorLabel(floor: FloorId, language: Language) {
  return language === 'zh' ? `${floor[0]} 楼` : `Floor ${floor[0]}`
}

export function durationMinutes(start: string, end: string) {
  const toMinutes = (time: string) => {
    const [hours, minutes] = time.split(':').map(Number)
    return hours * 60 + minutes
  }
  return toMinutes(end) - toMinutes(start)
}

export function isOpenBooking(booking: Booking) {
  return booking.status === 'upcoming' || booking.status === 'active'
}

export function bookingStatus(booking: Booking, t: (zh: string, en: string) => string) {
  if (booking.status === 'released') {
    switch (booking.releaseReason) {
      case 'late':
        return {
          label: booking.penaltyApplied ? t('缺席释放', 'No-show release') : t('签到超时释放', 'Check-in expired'),
          tone: booking.penaltyApplied ? 'absence' : 'closed',
          description: t('签到宽限期结束，系统已结束预约。', 'The check-in grace period ended and the booking was closed.'),
        }
      case 'empty':
        return {
          label: t('空置释放', 'Vacancy release'),
          tone: booking.penaltyApplied ? 'absence' : 'closed',
          description: t('系统检测到座位持续无人，已结束预约。', 'The booking ended after the seat was detected without a person for the vacancy window.'),
        }
      case 'timeout':
        return {
          label: t('到期释放', 'Expired'),
          tone: 'closed',
          description: t('预约时段已结束，座位已释放。', 'The booking time ended and the seat was released.'),
        }
      case 'manual':
        return {
          label: t('已提前结束', 'Ended early'),
          tone: 'closed',
          description: t('你已提前结束这次预约。', 'You ended this booking early.'),
        }
      default:
        return {
          label: t('已释放', 'Released'),
          tone: 'closed',
          description: t('本次预约的座位已释放。', 'The seat for this booking has been released.'),
        }
    }
  }

  if (booking.status === 'active' && booking.attendanceStatus) {
    switch (booking.attendanceStatus) {
      case 'awaiting_check_in':
        return {
          label: t('待签到', 'Awaiting check-in'), tone: 'upcoming',
          description: t('预约时段已开始，请在预约座位提交现场座位码。', 'Your time slot has started. Enter the code at your reserved seat.'),
        }
      case 'check_in_pending':
        return {
          label: t('等待核验', 'Verification pending'), tone: 'upcoming',
          description: t('座位码已提交，系统正在等待现场设备上报。', 'The seat code was submitted. Verification is waiting for a device report.'),
        }
      case 'present':
        return {
          label: t('在座已核验', 'Presence verified'), tone: 'active',
          description: t('签到声明已与同一预约座位的有人信号匹配。', 'A person was detected at the booked seat after the seat code was submitted.'),
        }
      case 'away':
        return {
          label: t('暂离', 'Away'), tone: 'upcoming',
          description: t('已登记暂离。回到原座位后，请再次提交现场座位码。', 'Your temporary absence is recorded. Enter the seat code again when you return.'),
        }
      case 'unverified':
        return {
          label: t('到场未核实', 'Presence unverified'), tone: 'upcoming',
          description: t('当前缺少足以核实到场的设备信号。', 'A device report sufficient to verify presence is currently unavailable.'),
        }
    }
  }

  return {
    upcoming: {
      label: t('待使用', 'Upcoming'),
      tone: 'upcoming',
      description: t('座位已为你保留，开始后可在预约座位签到。', 'Your seat is reserved. Check in at the seat after the time slot starts.'),
    },
    active: {
      label: t('进行中', 'In progress'),
      tone: 'active',
      description: t('预约正在进行，可提前结束并释放座位。', 'Your booking is in progress. You can release the seat early.'),
    },
    cancelled: {
      label: t('已取消', 'Cancelled'),
      tone: 'closed',
      description: t('本次预约已结束。', 'This booking has ended.'),
    },
    completed: {
      label: t('已完成', 'Completed'),
      tone: 'closed',
      description: t('本次预约已结束。', 'This booking has ended.'),
    },
  }[booking.status]
}
