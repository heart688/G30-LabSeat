import type { SeatStatus } from '../types'

type GlyphStatus = SeatStatus | 'selected'

interface SeatMapGlyphProps {
  name: string
  status: GlyphStatus
  mine?: boolean
  showNumber: boolean
}

export function SeatMapGlyph({ name, status, mine, showNumber }: SeatMapGlyphProps) {
  const badge = status === 'booked' || status === 'blocked' || status === 'in_use' || status === 'selected'
  return (
    <g aria-hidden="true" className="floor-map__glyph" data-detailed={showNumber || undefined}>
      <circle className="floor-map__seat-hit" r="3.18" />
      <rect className="floor-map__seat-focus" x="-3.03" y="-2.99" width="6.06" height="5.98" rx="1.18" />
      <path className="floor-map__chair" d="M-1.42 1.21h2.84v.84a.66.66 0 0 1-.66.66H-.76a.66.66 0 0 1-.66-.66Z" />
      <rect className="floor-map__seat-mark" x="-2.65" y="-2.56" width="5.3" height="4.1" rx=".83" />
      {showNumber && (
        <text
          className="floor-map__seat-number"
          x="0"
          y="-.42"
          textAnchor="middle"
          dominantBaseline="central"
          fontSize={name.length > 3 ? 2.2 : 2.4}
          textLength={name.length > 3 ? 4.66 : undefined}
          lengthAdjust={name.length > 3 ? 'spacingAndGlyphs' : undefined}
        >
          {name}
        </text>
      )}
      {mine && (
        <rect className="floor-map__seat-ring" x="-2.98" y="-2.89" width="5.96" height="5.77" rx="1.04" />
      )}
      {badge && (
        <g className="floor-map__seat-badge" transform={showNumber ? 'translate(2.08 -2.24)' : undefined}>
          <circle r={showNumber ? 0.96 : 1.16} />
          <StatusMark status={status} />
        </g>
      )}
    </g>
  )
}

export function SeatMapLegendIcon({ status }: { status: GlyphStatus | 'mine' }) {
  return (
    <svg className="floor-map__legend-icon" data-status={status} viewBox="-2 -2 4 4" aria-hidden="true">
      <rect x="-1.65" y="-1.6" width="3.3" height="3.2" rx=".8" />
      {status !== 'mine' && <g transform="scale(1.65)"><StatusMark status={status} /></g>}
    </svg>
  )
}

function StatusMark({ status }: { status: GlyphStatus }) {
  if (status === 'booked') {
    return <path className="floor-map__state-mark" d="M0-.52V.04l.39.22" />
  }
  if (status === 'blocked') {
    return <path className="floor-map__state-mark" d="m-.43.43.86-.86" />
  }
  if (status === 'selected') {
    return <path className="floor-map__state-mark" d="m-.48 0 .3.32.63-.67" />
  }
  if (status === 'in_use') {
    return <circle className="floor-map__state-mark" r=".3" />
  }
  return null
}
