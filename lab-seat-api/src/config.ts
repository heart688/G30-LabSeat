import type { LabRules } from './types.js'

export const PORT = Number(process.env.PORT ?? 8787)

export const RULES: LabRules = {
  maxBookingsPerDay: 3,
  maxDurationMinutes: 240,
  graceMinutes: 10,
  emptyReleaseMinutes: 15,
  penaltyReleasesPerWeek: 2,
  penaltyWindowDays: 7,
}

export const SENSOR_KEY = process.env.LABSEAT_SENSOR_KEY || undefined
export const REVIEW_KEY = process.env.LABSEAT_REVIEW_KEY || undefined
export const DEMO_ENABLED = process.env.LABSEAT_DEMO_ENABLED === '1'
export const REPLAY_ENABLED = process.env.LABSEAT_REPLAY_ENABLED === '1'
if (REPLAY_ENABLED && (!DEMO_ENABLED || !process.env.LABSEAT_DATA_DIR)) {
  throw new Error('Replay requires LABSEAT_DEMO_ENABLED=1 and an explicit, isolated LABSEAT_DATA_DIR.')
}
export const OBSERVATION_MAX_AGE_MS = 120_000
export const OBSERVATION_MAX_GAP_MS = 30_000

function loadSensorBindings(raw: string | undefined): Map<string, Set<string>> | null {
  if (!raw) return null
  const config: unknown = JSON.parse(raw)
  if (typeof config !== 'object' || config === null || Array.isArray(config)) {
    throw new Error('LABSEAT_SENSOR_BINDINGS must be a JSON object of source IDs and seat ID lists.')
  }
  const bindings = new Map<string, Set<string>>()
  for (const [sourceId, seatIds] of Object.entries(config)) {
    if (!sourceId || !Array.isArray(seatIds) || seatIds.some((seatId) => typeof seatId !== 'string')) {
      throw new Error('LABSEAT_SENSOR_BINDINGS must map every source ID to a list of seat IDs.')
    }
    bindings.set(sourceId, new Set<string>(seatIds))
  }
  return bindings
}

export const SENSOR_BINDINGS = loadSensorBindings(process.env.LABSEAT_SENSOR_BINDINGS)
export const MONITORED_SEATS = SENSOR_BINDINGS && new Set([...SENSOR_BINDINGS.values()].flatMap((seats) => [...seats]))
