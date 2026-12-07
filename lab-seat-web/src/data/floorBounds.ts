import type { FloorId } from '../types'
import raw4F from './demo/4F.json'
import raw5F from './demo/5F.json'

export interface FloorBounds {
  minX: number
  maxX: number
  minY: number
  maxY: number
}

interface Position {
  x: number
  y: number
}

interface RawSeat {
  spaceCode: string
  position: Position
}

export function boundsFromPoints(points: Position[]): FloorBounds {
  const xs = points.map(({ x }) => x)
  const ys = points.map(({ y }) => y)
  return {
    minX: Math.min(...xs),
    maxX: Math.max(...xs),
    minY: Math.min(...ys),
    maxY: Math.max(...ys),
  }
}

function floorLayout(seats: RawSeat[]) {
  const groups = new Map<string, Position[]>()
  for (const { spaceCode, position } of seats) {
    const area = spaceCode[1]
    const points = groups.get(area) ?? []
    points.push(position)
    groups.set(area, points)
  }
  const points = seats.map(({ position }) => position)
  return {
    points,
    bounds: boundsFromPoints(points),
    areas: [...groups.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([area, positions]) => ({
        area,
        count: positions.length,
        bounds: boundsFromPoints(positions),
      })),
  }
}

/**
 * Coordinates use a top-left origin with x increasing right and y increasing down.
 */
export const FLOOR_LAYOUTS: Record<FloorId, ReturnType<typeof floorLayout>> = {
  '4F': floorLayout(raw4F.seats),
  '5F': floorLayout(raw5F.seats),
}

export const FLOOR_BOUNDS: Record<FloorId, FloorBounds> = {
  '4F': FLOOR_LAYOUTS['4F'].bounds,
  '5F': FLOOR_LAYOUTS['5F'].bounds,
}

export function floorMapFrame(floor: FloorId, area = 'ALL', points?: Position[], hasBand = false) {
  const layout = FLOOR_LAYOUTS[floor]
  const zone = layout.areas.find((entry) => entry.area === area)
  const bounds = points?.length ? boundsFromPoints(points) : zone?.bounds ?? layout.bounds
  const isDetail = area !== 'ALL' || hasBand
  const padding = isDetail ? 13 : floor === '4F' ? 60 : 23
  const horizontalPadding = !isDetail && floor === '4F' ? 82 : padding
  return {
    x: bounds.minX - horizontalPadding,
    y: bounds.minY - padding,
    width: bounds.maxX - bounds.minX + horizontalPadding * 2,
    height: bounds.maxY - bounds.minY + padding * 2,
  }
}
