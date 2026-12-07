import { Router, type Request, type Response } from 'express'
import { z } from 'zod'
import { REPLAY_ENABLED, SENSOR_BINDINGS, SENSOR_KEY } from '../config.js'
import { requireServiceKey } from '../middleware/auth.js'
import { applyObservation } from '../services/bookingService.js'
import { moveReplayClock, operationalNow } from '../services/clock.js'

export const detectionsRouter = Router()
export const demoDetectionsRouter = Router()

const timestamp = z.string().datetime({ offset: true })
const report = z.object({
  eventId: z.string().trim().min(1).max(160),
  sourceId: z.string().trim().min(1).max(120).refine((source) => source !== 'operator-review'),
  seatId: z.string().trim().min(1).max(120),
  state: z.enum(['person_present', 'items_only', 'vacant', 'unknown']),
  timestamp,
})
const authenticateSensor = requireServiceKey('x-labseat-sensor-key', SENSOR_KEY)

function receiveObservation(req: Request, res: Response, replay: boolean) {
  const schema = report.extend({ evaluatedAt: replay ? timestamp.optional() : z.never().optional() }).strict()
  const parsed = schema.safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() })
  const { evaluatedAt, ...input } = parsed.data
  if (SENSOR_BINDINGS && !SENSOR_BINDINGS.get(input.sourceId)?.has(input.seatId)) {
    return res.status(403).json({ code: 'SENSOR_SEAT_MISMATCH', error: 'This source is not assigned to this seat.' })
  }
  if (replay && !moveReplayClock(new Date(evaluatedAt ?? input.timestamp))) {
    return res.status(409).json({ code: 'REPLAY_CLOCK', error: 'Replay time must not move backwards.' })
  }
  const result = applyObservation({ ...input, timestamp: new Date(input.timestamp).toISOString() }, operationalNow())
  if ('error' in result) {
    const status = result.code === 'SEAT_NOT_FOUND' ? 404 : result.code === 'OBSERVATION_CLOCK' ? 400 : 409
    return res.status(status).json(result)
  }
  return res.json({ ok: true, ...result, ...(replay ? { demonstration: true } : {}) })
}

detectionsRouter.post('/', authenticateSensor, (req, res) => {
  if (REPLAY_ENABLED) return res.status(404).json({ error: 'Live detection is disabled in replay mode.' })
  return receiveObservation(req, res, false)
})
demoDetectionsRouter.post('/', authenticateSensor, (req, res) => {
  if (!REPLAY_ENABLED) return res.status(404).json({ error: 'Replay is disabled.' })
  return receiveObservation(req, res, true)
})
