import { Router } from 'express'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { REVIEW_KEY } from '../config.js'
import { SEAT_BY_ID } from '../data/seats.js'
import { getDb } from '../db/index.js'
import { requireServiceKey } from '../middleware/auth.js'
import { decideReview } from '../services/bookingService.js'
import { operationalNow } from '../services/clock.js'
import { chinaDateISO, chinaTimeHM } from '../services/time.js'
import { store } from '../store.js'

export const reviewsRouter = Router()
reviewsRouter.use(requireServiceKey('x-labseat-review-key', REVIEW_KEY))

const note = z.string().trim().min(1).max(1000)

reviewsRouter.get('/pending', (_req, res) => {
  res.json({ reviews: store.pendingReviews() })
})

reviewsRouter.post('/:id/resolve', (req, res) => {
  const body = z.object({ decision: z.enum(['upheld', 'overturned']), note }).strict().safeParse(req.body)
  if (!body.success) return res.status(400).json({ error: body.error.flatten() })
  const result = decideReview(String(req.params.id), body.data.decision, body.data.note)
  if ('error' in result) return res.status(result.code === 'BOOKING_NOT_FOUND' ? 404 : 409).json(result)
  return res.json(result)
})

reviewsRouter.post('/seats/:seatId/clear', (req, res) => {
  const body = z.object({ note }).strict().safeParse(req.body)
  if (!body.success) return res.status(400).json({ error: body.error.flatten() })
  const seatId = String(req.params.seatId)
  if (!SEAT_BY_ID.has(seatId)) return res.status(404).json({ error: 'Seat not found.' })
  const clock = operationalNow()
  const now = clock.toISOString()
  getDb().transaction(() => {
    store.clearSeatHold(seatId, now, body.data.note)
    const booking = store.currentBookingForSeat(seatId, chinaDateISO(clock), chinaTimeHM(clock), now)
    if (booking) {
      const evidence = store.bookingEvidence(booking.id)
      store.saveBookingEvidence({
        bookingId: booking.id, sourceId: null, state: 'unknown', observedAt: now, absenceSince: null, vacancySince: null,
        sawPerson: Boolean(evidence?.sawPerson),
      })
    }
    store.insertObservation({
      eventId: `review-${randomUUID()}`, sourceId: 'operator-review', seatId, bookingId: null,
      state: 'unknown', timestamp: now,
    })
  }).immediate()
  return res.json({ ok: true, clearedAt: now })
})
