import cors from 'cors'
import express from 'express'
import { DEMO_ENABLED, REPLAY_ENABLED, RULES, SENSOR_KEY } from './config.js'
import { ALL_SEATS, LAYOUT_SOURCE } from './data/seats.js'
import { getDb } from './db/index.js'
import { authRouter } from './routes/auth.js'
import { bookingsRouter, demoBookingsRouter } from './routes/bookings.js'
import { demoDetectionsRouter, detectionsRouter } from './routes/detections.js'
import { meRouter } from './routes/me.js'
import { reviewsRouter } from './routes/reviews.js'
import { seatsRouter } from './routes/seats.js'

export function createApp() {
  getDb()
  const app = express()
  app.use(cors())
  app.use(express.json({ limit: '16kb' }))

  app.get('/health', (_req, res) => res.json({ ok: true, seats: ALL_SEATS.length, rules: RULES }))
  app.get('/api/rules', (_req, res) => res.json({ rules: RULES }))
  app.get('/api/operations', (_req, res) => res.json({
    monitoringEnabled: Boolean(SENSOR_KEY) && !REPLAY_ENABLED,
    demoEnabled: DEMO_ENABLED,
    replayEnabled: REPLAY_ENABLED,
    layoutSource: LAYOUT_SOURCE,
  }))

  app.use('/api/auth', authRouter)
  app.use('/api/me', meRouter)
  app.use('/api/seats', seatsRouter)
  app.use('/api/bookings', bookingsRouter)
  app.use('/api/detections', detectionsRouter)
  app.use('/api/reviews', reviewsRouter)
  app.use('/api/demo/bookings', demoBookingsRouter)
  app.use('/api/demo/detections', demoDetectionsRouter)
  return app
}
