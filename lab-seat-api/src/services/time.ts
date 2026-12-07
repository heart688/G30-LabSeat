const campusDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})
const campusTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Shanghai',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})
export const MINUTE_MS = 60_000
export const DAY_MS = 24 * 60 * MINUTE_MS

export function chinaDateISO(now = new Date()): string {
  return campusDate.format(now)
}

export function chinaTimeHM(now = new Date()): string {
  return campusTime.format(now)
}

export function addDaysISO(iso: string, days: number): string {
  const day = new Date(`${iso}T00:00:00Z`)
  return new Date(day.getTime() + days * DAY_MS).toISOString().slice(0, 10)
}

export function isDateISO(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false
  const parsed = new Date(`${date}T00:00:00Z`)
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date
}

export const isTimeHM = (time: string) => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)

export function parseHm(hm: string): number {
  const [h, m] = hm.split(':').map(Number)
  return (h ?? 0) * 60 + (m ?? 0)
}

export function minutesBetween(start: string, end: string): number {
  return parseHm(end) - parseHm(start)
}

/** Appointments use Fuzhou civil time regardless of the host timezone. */
export function atCampus(date: string, hm: string): number {
  return Date.parse(`${date}T${hm}:00+08:00`)
}
