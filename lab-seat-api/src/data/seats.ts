import { readFileSync } from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import demo4F from './4F.json' with { type: 'json' }
import demo5F from './5F.json' with { type: 'json' }
import type { FloorId, SeatRecord } from '../types.js'

const configuredDirectory = process.env.LABSEAT_LAYOUT_DIR
export const LAYOUT_SOURCE: 'demo' | 'custom' = configuredDirectory ? 'custom' : 'demo'

const layoutSchema = z.object({
  seats: z.array(z.object({
    spaceName: z.string().trim().min(1),
    spaceId: z.union([z.string().trim().min(1), z.number().int().nonnegative()]).transform(String),
    spaceCode: z.string().trim().min(2),
    position: z.object({ x: z.number().finite(), y: z.number().finite() }),
    blocked: z.boolean().optional(),
  })).min(1),
})

function loadFloor(floor: FloorId): SeatRecord[] {
  const raw: unknown = configuredDirectory
    ? JSON.parse(readFileSync(path.join(configuredDirectory, `${floor}.json`), 'utf8'))
    : floor === '4F' ? demo4F : demo5F
  const result = layoutSchema.safeParse(raw)
  if (!result.success) {
    throw new Error(`Invalid ${floor} ${LAYOUT_SOURCE} layout: ${result.error.issues[0]?.message}`)
  }
  return result.data.seats.map((seat, index) => {
    const area = seat.spaceCode[1]!.toUpperCase()
    return {
      id: `seat-${seat.spaceId}`,
      spaceId: seat.spaceId,
      spaceCode: seat.spaceCode,
      spaceName: seat.spaceName,
      floor,
      area,
      label: `${floor}-${seat.spaceName}`,
      x: seat.position.x,
      y: seat.position.y,
      blocked: seat.blocked ?? (LAYOUT_SOURCE === 'demo' && (Number(seat.spaceId) || index) % 97 === 0),
    }
  })
}

export const ALL_SEATS = [...loadFloor('4F'), ...loadFloor('5F')]
export const SEAT_BY_ID = new Map(ALL_SEATS.map((seat) => [seat.id, seat]))

if (SEAT_BY_ID.size !== ALL_SEATS.length ||
    new Set(ALL_SEATS.map((seat) => seat.spaceCode.toUpperCase())).size !== ALL_SEATS.length) {
  throw new Error('Each seat in a layout must have a unique ID and seat code.')
}
