import { createApp } from './app.js'
import { PORT, REPLAY_ENABLED } from './config.js'
import { closeDb } from './db/index.js'
import { advanceBookings } from './services/bookingService.js'

const app = createApp()
const timer = REPLAY_ENABLED ? undefined : setInterval(() => advanceBookings(), 15_000)
timer?.unref()

const server = app.listen(PORT, process.env.LABSEAT_HOST ?? '0.0.0.0', () => {
  console.log(`LabSeat API on http://127.0.0.1:${PORT} (${REPLAY_ENABLED ? 'isolated replay' : 'normal mode'})`)
})

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    if (timer) clearInterval(timer)
    server.close(() => closeDb())
  })
}
