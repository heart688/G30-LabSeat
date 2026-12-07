import { RULES } from '../config.js'
import type { Booking } from '../types.js'
import { minutesBetween, parseHm } from './time.js'

export const OPEN_START = '08:00'
export const OPEN_END = '22:00'
export const SLOT_MINUTES = 120

export type TimeSlot = { startTime: string; endTime: string }

function toHm(totalMinutes: number): string {
  const h = Math.floor(totalMinutes / 60)
  const m = totalMinutes % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

export function rangesOverlap(
  aStart: string,
  aEnd: string,
  bStart: string,
  bEnd: string,
): boolean {
  return parseHm(aStart) < parseHm(bEnd) && parseHm(bStart) < parseHm(aEnd)
}

export function allDaySlots(): TimeSlot[] {
  const slots: TimeSlot[] = []
  let cursor = parseHm(OPEN_START)
  const close = parseHm(OPEN_END)
  while (cursor + SLOT_MINUTES <= close) {
    const startTime = toHm(cursor)
    const endTime = toHm(cursor + SLOT_MINUTES)
    if (minutesBetween(startTime, endTime) <= RULES.maxDurationMinutes) {
      slots.push({ startTime, endTime })
    }
    cursor += SLOT_MINUTES
  }
  return slots
}

export function availableSlotsForSeat(
  busy: Pick<Booking, 'startTime' | 'endTime' | 'status'>[],
): TimeSlot[] {
  const active = busy.filter((b) => b.status === 'upcoming' || b.status === 'active')
  return allDaySlots().filter(
    (slot) =>
      !active.some((b) => rangesOverlap(slot.startTime, slot.endTime, b.startTime, b.endTime)),
  )
}
