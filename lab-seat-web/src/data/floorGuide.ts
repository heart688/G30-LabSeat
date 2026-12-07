import raw4F from './demo/4F.json'
import raw5F from './demo/5F.json'
import demoRegions from './demo/regions.json'
import type { FloorId, Seat } from '../types'

export type FacilityFilter = 'lifts' | 'restrooms' | 'stairs' | 'escalators'

export function parseFacilityFilter(value: string | null): FacilityFilter | undefined {
  switch (value) {
    case 'lifts':
    case 'restrooms':
    case 'stairs':
    case 'escalators':
      return value
  }
}

type Point = readonly [number, number]
type Text = readonly [zh: string, en: string]

export interface GuideBand {
  id: string
  label: string
  start: number
  end: number
  anchor: Point
  hotspot: string
  areas: string[]
  points: { x: number; y: number }[]
}

interface Landmark {
  id: string
  kind: Exclude<FacilityFilter, 'escalators'>
  anchor: Point
  badge: Point
  name: Text
  location: Text
  nearby: string[]
}

export const guideImages = {
  '4F': { origin: [0, 0], size: [732, 735] },
  '5F': { origin: [0, 0], size: [586, 399] },
} as const

export function isSeatInGuideBand(seat: Pick<Seat, 'spaceName'>, band: Pick<GuideBand, 'start' | 'end'>) {
  const number = Number.parseInt(seat.spaceName, 10)
  return number >= band.start && number <= band.end
}

function bandsForFloor(floor: FloorId, seats: typeof raw4F.seats) {
  return demoRegions[floor].map(({ id, x, y, width, height }) => {
    const anchor: Point = [x + width / 2, y + height / 2]
    const hotspot = `M${x} ${y}h${width}v${height}h-${width}Z`
    const [start, end] = id.split('-').map(Number)
    const group = seats.filter((seat) => isSeatInGuideBand(seat, { start, end }))
    return {
      id,
      label: id.replace('-', '–'),
      start,
      end,
      anchor,
      hotspot,
      areas: [...new Set(group.map((seat) => seat.spaceCode[1]))].sort(),
      points: group.map((seat) => seat.position),
    }
  })
}

export const GUIDE_BANDS: Record<FloorId, GuideBand[]> = {
  '4F': bandsForFloor('4F', raw4F.seats),
  '5F': bandsForFloor('5F', raw5F.seats),
}

export function findGuideBand(floor: FloorId, key: string | null): GuideBand | undefined {
  return GUIDE_BANDS[floor].find((band) => band.id === key)
}

// Only these schematic markers are shown with the synthetic demonstration layout.
// The broad facility relationships follow public descriptions of the study centre.
export const GUIDE_LANDMARKS: Record<FloorId, Landmark[]> = {
  '4F': [
    {
      id: '4f-elevators', kind: 'lifts', anchor: [345, 296], badge: [363, 312],
      name: ['电梯厅', 'Elevator lobby'],
      location: ['图中靠左，邻近 001–204 学习区。', 'The elevator lobby is beside study area 001–204.'],
      nearby: ['001-204'],
    },
    {
      id: '4f-restrooms-core', kind: 'restrooms', anchor: [339, 232], badge: [357, 244],
      name: ['电梯厅旁卫生间', 'Restroom by the elevator lobby'],
      location: ['在电梯厅上方，靠近 001–204 学习区。', 'Above the elevator lobby, near study area 001–204.'],
      nearby: ['001-204'],
    },
    {
      id: '4f-restrooms-lower', kind: 'restrooms', anchor: [513, 538], badge: [457, 556],
      name: ['南侧卫生间', 'South restroom'],
      location: ['邻近 737–758 和 759–804 学习区。', 'Near study areas 737–758 and 759–804.'],
      nearby: ['737-758', '759-804'],
    },
    {
      id: '4f-stairs-to-5f', kind: 'stairs', anchor: [333, 176], badge: [376, 187],
      name: ['通往五层楼梯', 'Stairs to floor 5'],
      location: ['位于电梯厅和卫生间上方。', 'The stairs are above the elevator lobby and restroom.'],
      nearby: ['001-204', '205-268'],
    },
    {
      id: '4f-stairs-upper', kind: 'stairs', anchor: [524, 191], badge: [520, 209],
      name: ['东侧楼梯', 'East stairs'],
      location: ['靠近 269–368 和 369–416 学习区。', 'Beside study areas 269–368 and 369–416.'],
      nearby: ['269-368', '369-416'],
    },
  ],
  '5F': [
    {
      id: '5f-elevators', kind: 'lifts', anchor: [357, 189], badge: [383, 192],
      name: ['电梯厅', 'Elevator lobby'],
      location: ['图中央，805–870 学习区在左，871–919 学习区在下方。', 'In the centre, with areas 805–870 to the left and 871–919 below.'],
      nearby: ['805-837', '838-870', '871-919'],
    },
    {
      id: '5f-stairs-to-4f', kind: 'stairs', anchor: [292, 106], badge: [331, 122],
      name: ['通往四层楼梯', 'Stairs to floor 4'],
      location: ['图中靠上，805–837 学习区与电梯厅之间。', 'Upstairs on the guide, between area 805–837 and the elevator lobby.'],
      nearby: ['805-837'],
    },
  ],
}
