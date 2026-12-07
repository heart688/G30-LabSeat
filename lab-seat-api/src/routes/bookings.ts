import { Router } from 'express'
import type { Response } from 'express'
import { z } from 'zod'
import { DEMO_ENABLED, REPLAY_ENABLED } from '../config.js'
import { requireAuth, type AuthedRequest } from '../middleware/auth.js'
import {
  actOnAttendance, cancelBooking, createBooking, getUserBooking, penaltySummary,
  requestReview, simulateRelease, userBookings, type ServiceFailure,
} from '../services/bookingService.js'
import { moveReplayClock } from '../services/clock.js'
import { isDateISO, isTimeHM } from '../services/time.js'

export const bookingsRouter = Router()
export const demoBookingsRouter = Router()

const bookingInput = z.object({
  seatId: z.string().min(1).max(120),
  startTime: z.string().refine(isTimeHM),
  endTime: z.string().refine(isTimeHM),
  date: z.string().refine(isDateISO).optional(),
})
const seatCode = z.string().trim().min(1).max(80)
const releaseReason = z.enum(['late', 'empty', 'timeout'])
const replayTimestamp = z.string().datetime({ offset: true })

function failure(res: Response, result: ServiceFailure) {
  const status = result.code === 'BOOKING_NOT_FOUND' ? 404
    : result.code === 'USER_TIME_CONFLICT' || result.code === 'SEAT_NEEDS_CLEARANCE' ? 409 : 400
  return res.status(status).json(result)
}

bookingsRouter.use(requireAuth)
demoBookingsRouter.use(requireAuth)

bookingsRouter.get('/mine', (req: AuthedRequest, res) => {
  res.json({ bookings: userBookings(req.user!.id) })
})

bookingsRouter.get('/:id', (req: AuthedRequest, res) => {
  const booking = getUserBooking(req.user!.id, String(req.params.id))
  if (!booking) return failure(res, { code: 'BOOKING_NOT_FOUND', error: 'Booking not found.' })
  return res.json({ booking })
})

bookingsRouter.post('/', (req: AuthedRequest, res) => {
  const body = bookingInput.strict().safeParse(req.body)
  if (!body.success) return res.status(400).json({ error: body.error.flatten() })
  const { date, ...input } = body.data
  const result = createBooking(req.user!, date ? { ...input, date } : input)
  return 'error' in result ? failure(res, result) : res.status(201).json(result)
})

bookingsRouter.post('/:id/cancel', (req: AuthedRequest, res) => {
  const result = cancelBooking(req.user!, String(req.params.id))
  return 'error' in result ? failure(res, result) : res.json(result)
})

for (const action of ['check-in', 'leave', 'return'] as const) {
  const actionBody = action === 'leave' ? z.object({ seatCode: z.never().optional() }) : z.object({ seatCode })
  bookingsRouter.post(`/:id/${action}`, (req: AuthedRequest, res) => {
    const body = actionBody.strict().safeParse(req.body ?? {})
    if (!body.success) return res.status(400).json({ error: body.error.flatten() })
    const result = actOnAttendance(req.user!, String(req.params.id), action, body.data.seatCode)
    return 'error' in result ? failure(res, result) : res.json(result)
  })

  demoBookingsRouter.post(`/:id/${action}`, (req: AuthedRequest, res) => {
    if (!REPLAY_ENABLED) return res.status(404).json({ error: 'Replay is disabled.' })
    const body = actionBody.extend({ now: replayTimestamp }).strict().safeParse(req.body)
    if (!body.success) return res.status(400).json({ error: body.error.flatten() })
    if (!moveReplayClock(new Date(body.data.now))) {
      return failure(res, { code: 'REPLAY_CLOCK', error: 'Replay time must not move backwards.' })
    }
    const result = actOnAttendance(req.user!, String(req.params.id), action, body.data.seatCode)
    return 'error' in result ? failure(res, result) : res.json(result)
  })
}

bookingsRouter.post('/:id/review', (req: AuthedRequest, res) => {
  const body = z.object({ message: z.string().trim().max(1000).optional() }).strict().safeParse(req.body ?? {})
  if (!body.success) return res.status(400).json({ error: body.error.flatten() })
  const result = requestReview(req.user!, String(req.params.id), body.data.message ?? '')
  return 'error' in result ? failure(res, result) : res.json(result)
})

demoBookingsRouter.post('/', (req: AuthedRequest, res) => {
  if (!REPLAY_ENABLED) return res.status(404).json({ error: 'Replay is disabled.' })
  const body = bookingInput.extend({ now: replayTimestamp }).strict().safeParse(req.body)
  if (!body.success) return res.status(400).json({ error: body.error.flatten() })
  const { date, now, ...input } = body.data
  if (!moveReplayClock(new Date(now))) {
    return failure(res, { code: 'REPLAY_CLOCK', error: 'Replay time must not move backwards.' })
  }
  const result = createBooking(req.user!, date ? { ...input, date } : input)
  return 'error' in result ? failure(res, result) : res.status(201).json(result)
})

function demoRelease(req: AuthedRequest, res: Response) {
  if (!DEMO_ENABLED) return res.status(404).json({ error: 'Simulation is disabled.' })
  const body = z.object({ reason: releaseReason }).strict().safeParse(req.body)
  if (!body.success) return res.status(400).json({ error: body.error.flatten() })
  const result = simulateRelease(req.user!, String(req.params.id), body.data.reason)
  return 'error' in result ? failure(res, result)
    : res.json({ ...result, penaltyCount: penaltySummary(req.user!.id).penaltyReleaseCount, demonstration: true })
}
demoBookingsRouter.post('/:id/release', demoRelease)
bookingsRouter.post('/:id/release', demoRelease)
