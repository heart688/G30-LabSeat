import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

test('isolated HTTP replay advances the same lifecycle without a wall-clock wait or a real strike', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'labseat-replay-'))
  process.env['LABSEAT_DATA_DIR'] = directory
  delete process.env['LABSEAT_LAYOUT_DIR']
  process.env['LABSEAT_SENSOR_KEY'] = 'replay-sensor'
  process.env['LABSEAT_DEMO_ENABLED'] = '1'
  process.env['LABSEAT_REPLAY_ENABLED'] = '1'
  delete process.env['LABSEAT_SENSOR_BINDINGS']

  const { createApp } = await import('../src/app.js')
  const { ALL_SEATS } = await import('../src/data/seats.js')
  const { closeDb } = await import('../src/db/index.js')
  const server = createApp().listen(0, '127.0.0.1')
  await new Promise<void>((resolve, reject) => server.once('listening', resolve).once('error', reject))
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const url = `http://127.0.0.1:${address.port}`
  const post = (endpoint: string, body: object, headers: Record<string, string> = {}) =>
    fetch(url + endpoint, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })

  try {
    const first = ALL_SEATS.find((seat) => !seat.blocked)!
    const second = ALL_SEATS.find((seat) => !seat.blocked && seat.id !== first.id)!
    const start = Date.parse('2027-08-02T09:00:00+08:00')
    const date = '2027-08-02'
    const at = (seconds: number) => new Date(start + seconds * 1000).toISOString()
    const login = await post('/api/auth/login', { studentId: 'replay-learner', name: 'Replay learner' })
    const { token } = await login.json()
    const user = { Authorization: `Bearer ${token}` }
    const sensor = { 'x-labseat-sensor-key': 'replay-sensor' }
    const make = (seatId: string, startTime: string, endTime: string, seconds: number) =>
      post('/api/demo/bookings', { seatId, date, startTime, endTime, now: at(seconds) }, user)
    const read = (bookingId: string) => fetch(`${url}/api/bookings/${bookingId}`, { headers: user }).then((res) => res.json())
    const detect = (seatId: string, state: string, seconds: number) => post('/api/demo/detections', {
      eventId: `replay-${seatId}-${seconds}`, sourceId: 'replay-fixture', seatId, state, timestamp: at(seconds),
    }, sensor)

    const created = await make(first.id, '09:00', '09:30', -60)
    assert.equal(created.status, 201)
    const firstBooking = (await created.json()).booking
    assert.equal(firstBooking.demonstration, true)
    assert.equal(firstBooking.status, 'upcoming')
    const normal = await post('/api/detections', {}, sensor)
    assert.equal(normal.status, 404)
    for (let seconds = 0; seconds < 600; seconds += 15) {
      assert.equal((await detect(first.id, 'vacant', seconds)).status, 200)
    }
    assert.equal((await read(firstBooking.id)).booking.status, 'active')
    const late = await detect(first.id, 'vacant', 600)
    assert.equal(late.status, 200)
    const event = await late.json()
    assert.equal(event.demonstration, true)
    assert.equal(event.releasedBooking.releaseReason, 'late')
    assert.equal(event.releasedBooking.penaltyApplied, false)
    assert.equal((await detect(first.id, 'vacant', 585)).status, 409)

    const attended = await make(second.id, '09:11', '10:00', 615)
    assert.equal(attended.status, 201)
    const attendedBooking = (await attended.json()).booking
    const checkIn = await post(`/api/demo/bookings/${attendedBooking.id}/check-in`, { seatCode: second.spaceCode, now: at(660) }, user)
    assert.equal((await checkIn.json()).booking.attendanceStatus, 'check_in_pending')
    assert.equal((await detect(second.id, 'person_present', 675)).status, 200)
    assert.equal((await read(attendedBooking.id)).booking.attendanceStatus, 'present')
    for (let seconds = 690; seconds <= 1590; seconds += 15) {
      assert.equal((await detect(second.id, 'items_only', seconds)).status, 200)
    }
    const left = (await read(attendedBooking.id)).booking
    assert.equal(left.releaseReason, 'empty')
    assert.equal(left.penaltyApplied, false)
    const ops = await fetch(`${url}/api/operations`).then((res) => res.json())
    assert.deepEqual(ops, { monitoringEnabled: false, demoEnabled: true, replayEnabled: true, layoutSource: 'demo' })
    const me = await fetch(`${url}/api/me`, { headers: user }).then((res) => res.json())
    assert.equal(me.penaltyReleaseCount, 0)
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
    closeDb()
    rmSync(directory, { recursive: true, force: true })
  }
})
