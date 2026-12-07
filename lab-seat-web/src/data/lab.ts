import type { LabRules } from '../types'

export const RULES: LabRules = {
  maxBookingsPerDay: 3,
  maxDurationMinutes: 240,
  graceMinutes: 10,
  emptyReleaseMinutes: 15,
  penaltyReleasesPerWeek: 2,
  penaltyWindowDays: 7,
}
