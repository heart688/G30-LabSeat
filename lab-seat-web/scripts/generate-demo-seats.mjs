// LabSeat contributors. SPDX-License-Identifier: AGPL-3.0-only
// Generate the public illustration and seats from original rectangles and grids.
import { writeFileSync } from 'node:fs'

const floors = {
  '4F': [
    ['001-204', 'K', 72, 156, 204, 210],
    ['205-268', 'B', 72, 61, 204, 74],
    ['269-368', 'C', 298, 61, 362, 91],
    ['369-416', 'D', 570, 174, 90, 130],
    ['417-476', 'E', 570, 325, 90, 151],
    ['477-616', 'F', 72, 388, 204, 181],
    ['617-640', 'G', 298, 388, 88, 108],
    ['641-736', 'H', 72, 591, 314, 86],
    ['737-758', 'J', 408, 591, 106, 86],
    ['759-804', 'A', 536, 498, 124, 179],
  ],
  '5F': [
    ['805-837', 'A', 70, 74, 170, 106],
    ['838-870', 'B', 70, 205, 170, 120],
    ['871-919', 'C', 264, 240, 252, 85],
  ],
}
const skipped = new Set([202, 203, 254, 255, 412, 413, 473, 474, 643, 644, 645, 646])
const regions = {}

for (const [floor, areas] of Object.entries(floors)) {
  const floorNumber = floor[0]
  const mapName = `LabSeat demo ${floor}`
  const seats = []
  regions[floor] = []
  for (const [id, area, x, y, width, height] of areas) {
    const [start, end] = id.split('-').map(Number)
    const names = []
    for (let number = start; number <= end; number++) {
      if (!skipped.has(number)) names.push([number, String(number), 0])
      if (number === 45) names.push([number, '45-1', 1], [number, '45-2', 2])
    }
    const columns = Math.ceil(Math.sqrt(names.length * width / height))
    const rows = Math.ceil(names.length / columns)
    names.forEach(([number, spaceName, suffix], index) => {
      const spaceId = number === 1 ? '422' : String((floor === '4F' ? 10000 : 20000) + number + suffix * 1000)
      const code = String(number).padStart(3, '0')
      const spaceCode = `${floorNumber}${area}${code}${suffix ? `-${suffix}` : ''}`
      const position = {
        x: +(x + 9 + (index % columns + 0.5) * (width - 18) / columns).toFixed(2),
        y: +(y + 9 + (Math.floor(index / columns) + 0.5) * (height - 18) / rows).toFixed(2),
      }
      seats.push({ spaceName, spaceId, spaceCode, mapName, position })
    })
    regions[floor].push({ id, area, x, y, width, height })
  }
  writeFileSync(new URL(`../src/data/demo/${floor}.json`, import.meta.url), JSON.stringify({ seats }, null, 2) + '\n')
}
writeFileSync(new URL('../src/data/demo/regions.json', import.meta.url), JSON.stringify(regions, null, 2) + '\n')
