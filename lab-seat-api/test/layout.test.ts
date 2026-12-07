import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'

const directory = mkdtempSync(path.join(tmpdir(), 'labseat-custom-layout-'))
process.env.LABSEAT_DATA_DIR = directory
process.env.LABSEAT_LAYOUT_DIR = directory
process.env.LABSEAT_REPLAY_ENABLED = '0'
for (const level of [4, 5]) {
  const record = {
    spaceName: 'Custom seat',
    spaceId: level === 4 ? '97' : 'example-5',
    spaceCode: `${level}Z001`,
    position: { x: level * 11, y: level * 5 },
    ...(level === 5 ? { blocked: true } : {}),
  }
  writeFileSync(path.join(directory, `${level}F.json`), JSON.stringify({ seats: [record] }))
}
const { ALL_SEATS, LAYOUT_SOURCE } = await import('../src/data/seats.js')
const { createBooking } = await import('../src/services/bookingService.js')
const { store } = await import('../src/store.js')
const { closeDb } = await import('../src/db/index.js')

after(() => {
  closeDb()
  rmSync(directory, { recursive: true, force: true })
})

test('an authorized layout retains its configured coordinates, codes and maintenance state', () => {
  assert.equal(LAYOUT_SOURCE, 'custom')
  assert.deepEqual(ALL_SEATS.map(({ id, floor, area, x, y, blocked }) => ({ id, floor, area, x, y, blocked })), [
    { id: 'seat-97', floor: '4F', area: 'Z', x: 44, y: 20, blocked: false },
    { id: 'seat-example-5', floor: '5F', area: 'Z', x: 55, y: 25, blocked: true },
  ])
  const user = store.upsertUser('custom-layout-test', 'Local test')
  const now = new Date('2027-01-20T01:00:00Z')
  const result = createBooking(user, { seatId: 'seat-97', date: '2027-01-20', startTime: '09:00', endTime: '10:00' }, now)
  assert.ok('booking' in result)
  assert.equal(result.booking.seatCode, '4Z001')
  assert.equal(result.booking.seatName, 'Custom seat')
})
