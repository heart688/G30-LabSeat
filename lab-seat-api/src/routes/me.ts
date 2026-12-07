import { Router } from 'express'
import { RULES } from '../config.js'
import type { AuthedRequest } from '../middleware/auth.js'
import { requireAuth } from '../middleware/auth.js'
import {
  advanceBookings,
  penaltySummary,
  myBookingsTodayCount,
} from '../services/bookingService.js'

export const meRouter = Router()

meRouter.get('/', requireAuth, (req: AuthedRequest, res) => {
  advanceBookings()
  const user = req.user!
  res.json({
    user: {
      id: user.id,
      name: user.name,
      studentId: user.studentId,
    },
    rules: RULES,
    ...penaltySummary(user.id),
    myBookingsTodayCount: myBookingsTodayCount(user.id),
  })
})
