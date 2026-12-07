import { Router } from 'express'
import { z } from 'zod'
import { RULES } from '../config.js'
import { listAreas, seatAvailability, seatViews } from '../services/bookingService.js'
import { operationalNow } from '../services/clock.js'
import { addDaysISO, chinaDateISO, isDateISO, isTimeHM, minutesBetween } from '../services/time.js'

export const seatsRouter = Router()

seatsRouter.get('/', (req, res) => {
  const query = z
    .object({
      floor: z.enum(['4F', '5F']).optional(),
      area: z.string().optional(),
      startTime: z.string().refine(isTimeHM).optional(),
      endTime: z.string().refine(isTimeHM).optional(),
      date: z.string().refine(isDateISO).optional(),
    })
    .safeParse(req.query)

  if (!query.success) {
    res.status(400).json({ error: query.error.flatten() })
    return
  }

  const { floor, area, startTime, endTime, date } = query.data
  if ((startTime && !endTime) || (!startTime && endTime)) {
    res.status(400).json({ error: 'Provide both startTime and endTime.' })
    return
  }
  const now = operationalNow()
  const day = date ?? chinaDateISO(now)
  if (date) {
    const firstDay = chinaDateISO(now)
    const lastDay = addDaysISO(firstDay, 7)
    if (date < firstDay || date > lastDay) {
      res.status(400).json({ error: `Bookings are open from ${firstDay} through ${lastDay}.` })
      return
    }
  }
  if (startTime && endTime) {
    const minutes = minutesBetween(startTime, endTime)
    if (minutes <= 0) {
      res.status(400).json({ error: 'End time must be after start time.' })
      return
    }
    if (minutes > RULES.maxDurationMinutes) {
      res.status(400).json({ error: `Max duration is ${RULES.maxDurationMinutes} minutes.` })
      return
    }
  }

  res.json({
    seats: seatViews(
      floor,
      area,
      startTime && endTime ? { date: day, startTime, endTime } : undefined,
      now,
    ),
  })
})

seatsRouter.get('/areas', (req, res) => {
  const floor = z.enum(['4F', '5F']).safeParse(req.query.floor ?? '4F')
  if (!floor.success) {
    res.status(400).json({ error: 'floor must be 4F or 5F' })
    return
  }
  res.json({ areas: listAreas(floor.data) })
})

seatsRouter.get('/:seatId/availability', (req, res) => {
  const seatId = String(req.params.seatId)
  const date = z
    .string()
    .refine(isDateISO)
    .optional()
    .safeParse(req.query.date)

  if (!date.success) {
    res.status(400).json({ error: 'date must be YYYY-MM-DD' })
    return
  }

  const result = seatAvailability(seatId, date.data)
  if (!result) {
    res.status(404).json({ error: 'Seat not found' })
    return
  }
  res.json(result)
})
