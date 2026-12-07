import { Router } from 'express'
import { z } from 'zod'
import { store } from '../store.js'
import { advanceBookings, penaltySummary } from '../services/bookingService.js'
import { RULES } from '../config.js'

export const authRouter = Router()

authRouter.post('/login', (req, res) => {
  const body = z
    .object({
      studentId: z.string().trim().min(1).max(100),
      name: z.string().trim().min(1).max(100).default('Student'),
    })
    .safeParse(req.body)

  if (!body.success) {
    res.status(400).json({ error: body.error.flatten() })
    return
  }

  advanceBookings()
  const user = store.upsertUser(body.data.studentId, body.data.name)
  res.json({
    token: user.token,
    user: {
      id: user.id,
      name: user.name,
      studentId: user.studentId,
    },
    ...penaltySummary(user.id),
    rules: RULES,
  })
})
