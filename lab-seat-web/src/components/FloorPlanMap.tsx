import { Armchair, ArrowLeft, Hand, Map as MapIcon, Maximize, Minus, Plus, RotateCcw } from 'lucide-react'
import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { boundsFromPoints, floorMapFrame } from '../data/floorBounds'
import { isSeatInGuideBand, type FacilityFilter, type GuideBand } from '../data/floorGuide'
import { observationLabels, seatObservationLabel } from '../data/observations'
import { useLanguage, type BilingualText } from '../i18n'
import type { FloorId, ObservationState, Seat, SeatStatus } from '../types'
import { GuideBanner } from './GuideBanner'
import { SeatMapGlyph, SeatMapLegendIcon } from './SeatMapGlyph'
import './floorMap.css'

const statusLabels: Record<SeatStatus, BilingualText> = {
  preview: ['座位预览', 'Seat preview'],
  free: ['可预约', 'Available'],
  booked: ['已预约', 'Booked'],
  in_use: ['使用中', 'In use'],
  blocked: ['暂停开放', 'Unavailable'],
}

const observationGlyphs: Record<ObservationState, SeatStatus> = {
  person_present: 'in_use',
  items_only: 'booked',
  vacant: 'free',
  unknown: 'preview',
}

const observationLegend: ObservationState[] = ['person_present', 'items_only', 'vacant', 'unknown']

const detailScale = 4.65
const numberScale = 3.9
const zoomStep = 1.35

type MapZoom = 'initial' | 'fit' | number
type Point = Pick<Seat, 'x' | 'y'>

interface MapDrag {
  pointerId: number
  originX: number
  originY: number
  left: number
  top: number
  active: boolean
}

interface FloorPlanMapProps {
  seats: Seat[]
  customLayout?: boolean
  floor: FloorId
  area?: string
  band?: GuideBand
  facility?: FacilityFilter
  guideOpen?: boolean
  onGuideChange?: (open: boolean, facility?: FacilityFilter) => void
  onFloorChange?: (floor: FloorId, facility?: FacilityFilter) => void
  onAreaChange?: (area: string) => void
  onBandChange?: (band: GuideBand) => void
  onOverview?: () => void
  selectedId?: string | null
  mineSeatIds?: Set<string>
  onSelect?: (seat: Seat) => void
  interactive?: boolean
  compact?: boolean
  observationMode?: boolean
}

function viewBoxFor(frame: ReturnType<typeof floorMapFrame>) {
  return `${frame.x} ${frame.y} ${frame.width} ${frame.height}`
}

export function FloorPlanMap({ floor, area, band, seats, guideOpen, facility, onGuideChange, onFloorChange, onBandChange, onOverview, ...props }: FloorPlanMapProps) {
  const { t } = useLanguage()
  const [localGuide, setLocalGuide] = useState(false)
  const showGuide = guideOpen ?? localGuide
  const floorSeats = seats.filter((seat) => seat.floor === floor)
  const onlyArea = floorSeats[0]?.area
  const shownArea = area ?? (onlyArea && floorSeats.every((seat) => seat.area === onlyArea) ? onlyArea : 'ALL')
  const displayedSeats = band ? floorSeats.filter((seat) => isSeatInGuideBand(seat, band))
    : shownArea === 'ALL' ? floorSeats : floorSeats.filter((seat) => seat.area === shownArea)
  const selectedSeat = floorSeats.find((seat) => seat.id === props.selectedId)

  function changeGuide(open: boolean, filter?: FacilityFilter) {
    setLocalGuide(open)
    onGuideChange?.(open, filter)
  }

  if (showGuide) {
    return (
      <section className="floor-map floor-map--guide">
        {(band || shownArea !== 'ALL' || selectedSeat) && (
          <header className="floor-map__toolbar">
            <button className="floor-map__back" type="button" onClick={() => changeGuide(false)}>
              <ArrowLeft size={16} aria-hidden="true" />{t('返回选座', 'Back to seats')}
            </button>
          </header>
        )}
        <GuideBanner
          floor={floor}
          area={shownArea}
          band={band}
          selectedSeat={selectedSeat}
          customSeats={props.customLayout ? floorSeats : undefined}
          facility={facility}
          onFacilityChange={onGuideChange ? (value) => changeGuide(true, value) : undefined}
          onFloorChange={onFloorChange}
          onBandChange={onBandChange}
          onAreaChange={props.onAreaChange}
        />
      </section>
    )
  }

  if (!displayedSeats.length) {
    return <div className="floor-map__empty">{t('当前分区暂无座位数据', 'There are no seat records for this area')}</div>
  }
  return (
    <FloorMapViewport
      key={`${floor}-${shownArea}-${band?.id ?? ''}`}
      {...props}
      floor={floor}
      area={shownArea}
      band={band}
      seats={displayedSeats}
      onGuideChange={changeGuide}
      onOverview={onOverview}
    />
  )
}

function FloorMapViewport({
  seats,
  floor,
  area = 'ALL',
  band,
  selectedId,
  mineSeatIds,
  onAreaChange,
  onOverview,
  onGuideChange,
  onSelect,
  interactive = false,
  compact = false,
  observationMode = false,
}: FloorPlanMapProps) {
  const { t } = useLanguage()
  const viewport = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [zoom, setZoom] = useState<MapZoom>('initial')
  const [focusId, setFocusId] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const drag = useRef<MapDrag | null>(null)
  const suppressClick = useRef(false)
  const zoomAnchor = useRef<Point | null>(null)
  const centered = useRef(false)
  const lastSelectedId = useRef(selectedId)
  const helpId = useId()

  const selectedSeat = seats.find((seat) => seat.id === selectedId)
  const canExploreSeats = Boolean((observationMode || interactive) && onSelect)
  const frame = useMemo(() => floorMapFrame(floor, area, seats, Boolean(band)), [floor, area, band, seats])
  const detailView = !compact && Boolean(band || area !== 'ALL')
  const fitScale = Math.min(size.width / frame.width, size.height / frame.height)
  const initialScale = fitScale && detailView ? Math.max(fitScale, detailScale) : fitScale
  const initialRatio = fitScale ? initialScale / fitScale : 1
  const maximumRatio = Math.max(3, initialRatio * 2.65)
  const zoomRatio = zoom === 'fit' ? 1 : zoom === 'initial' ? initialRatio : Math.min(zoom, maximumRatio)
  const scale = fitScale * zoomRatio
  const center = useMemo(() => mapEntryPoint(seats, frame, size, detailView ? initialScale : 0), [seats, frame, size, detailView, initialScale])
  const entrySeat = closestSeat(seats, center, canExploreSeats && !observationMode) ?? closestSeat(seats, center)
  const entryOutsideCenter = entrySeat && (
    Math.abs(entrySeat.x - center.x) * initialScale > size.width / 2 - 16 ||
    Math.abs(entrySeat.y - center.y) * initialScale > size.height / 2 - 16
  )
  const initialAnchor = selectedSeat ?? (entryOutsideCenter ? entrySeat : center)
  const focusedSeat =
    seats.find((seat) => seat.id === focusId) ??
    selectedSeat ??
    entrySeat
  const drawingWidth = frame.width * scale
  const drawingHeight = frame.height * scale
  const stageWidth = Math.max(size.width, drawingWidth)
  const stageHeight = Math.max(size.height, drawingHeight)
  const drawingLeft = (stageWidth - drawingWidth) / 2
  const drawingTop = (stageHeight - drawingHeight) / 2
  const canPan = !compact && (stageWidth - size.width > 1 || stageHeight - size.height > 1)
  const zones = useMemo(() => {
    if (area !== 'ALL' || band || compact) return []
    const groups = new Map<string, Seat[]>()
    for (const seat of seats) {
      const group = groups.get(seat.area) ?? []
      group.push(seat)
      groups.set(seat.area, group)
    }
    return [...groups].map(([zone, group]) => {
      const { minX, maxX, minY } = boundsFromPoints(group)
      return { zone, count: group.length, x: (minX + maxX) / 2, y: minY - 12 }
    })
  }, [area, band, compact, seats])
  const showNumbers = scale >= numberScale && !compact
  const hasMine = seats.some((seat) => mineSeatIds?.has(seat.id))

  useLayoutEffect(() => {
    const element = viewport.current
    if (!element) return
    const measure = () => {
      const width = element.clientWidth
      const height = element.clientHeight
      setSize((last) => last.width === width && last.height === height ? last : { width, height })
    }
    const observer = new ResizeObserver(measure)
    measure()
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  useLayoutEffect(() => {
    const element = viewport.current
    const anchor = zoomAnchor.current ?? (!centered.current ? initialAnchor : undefined)
    if (!element || !scale || !anchor) return
    zoomAnchor.current = null
    centered.current = true
    element.scrollLeft = drawingLeft + (anchor.x - frame.x) * scale - size.width / 2
    element.scrollTop = drawingTop + (anchor.y - frame.y) * scale - size.height / 2
  }, [zoom, scale, drawingLeft, drawingTop, size.width, size.height, frame.x, frame.y, initialAnchor])

  useLayoutEffect(() => {
    const element = viewport.current
    if (!element || !scale || lastSelectedId.current === selectedId) return
    lastSelectedId.current = selectedId
    if (!selectedSeat) return
    const x = drawingLeft + (selectedSeat.x - frame.x) * scale
    const y = drawingTop + (selectedSeat.y - frame.y) * scale
    const margin = 15
    if (x < element.scrollLeft + margin || x > element.scrollLeft + size.width - margin) {
      element.scrollLeft = x - size.width / 2
    }
    if (y < element.scrollTop + margin || y > element.scrollTop + size.height - margin) {
      element.scrollTop = y - size.height / 2
    }
  }, [selectedId, selectedSeat, drawingLeft, drawingTop, frame.x, frame.y, scale, size.width, size.height])

  function changeZoom(next: MapZoom) {
    const element = viewport.current
    if (!element || !scale) return
    const anchor = next === 'initial' ? initialAnchor : selectedSeat ?? {
      x: frame.x + (element.scrollLeft + size.width / 2 - drawingLeft) / scale,
      y: frame.y + (element.scrollTop + size.height / 2 - drawingTop) / scale,
    }
    if (next === zoom) {
      element.scrollLeft = drawingLeft + (anchor.x - frame.x) * scale - size.width / 2
      element.scrollTop = drawingTop + (anchor.y - frame.y) * scale - size.height / 2
      return
    }
    zoomAnchor.current = anchor
    setZoom(next)
  }

  function beginPan(event: PointerEvent<HTMLDivElement>) {
    suppressClick.current = false
    if (!canPan || event.pointerType !== 'mouse' || event.button !== 0) return
    drag.current = {
      pointerId: event.pointerId,
      originX: event.clientX,
      originY: event.clientY,
      left: event.currentTarget.scrollLeft,
      top: event.currentTarget.scrollTop,
      active: false,
    }
  }

  function movePan(event: PointerEvent<HTMLDivElement>) {
    const gesture = drag.current
    if (!gesture || gesture.pointerId !== event.pointerId) return
    const dx = event.clientX - gesture.originX
    const dy = event.clientY - gesture.originY
    if (!gesture.active) {
      if (Math.hypot(dx, dy) < 5) return
      gesture.active = true
      suppressClick.current = true
      event.currentTarget.setPointerCapture(event.pointerId)
      setDragging(true)
    }
    event.currentTarget.scrollLeft = gesture.left - dx
    event.currentTarget.scrollTop = gesture.top - dy
  }

  function endPan(event: PointerEvent<HTMLDivElement>) {
    if (drag.current?.pointerId !== event.pointerId) return
    drag.current = null
    setDragging(false)
  }

  function selectSeat(seat: Seat) {
    if (canExploreSeats && (observationMode || seat.status === 'free')) onSelect?.(seat)
  }

  function handleSeatKey(event: KeyboardEvent<SVGGElement>, seat: Seat) {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      selectSeat(seat)
      return
    }

    const next = nearestSeat(seats, seat, event.key)
    if (next) {
      event.preventDefault()
      const target = viewport.current?.querySelector<SVGGElement>(`[data-seat-id="${CSS.escape(next.id)}"]`)
      target?.focus({ preventScroll: true })
      const element = viewport.current
      if (!element || !target) return
      const targetBox = target.getBoundingClientRect()
      const box = element.getBoundingClientRect()
      if (targetBox.left < box.left) element.scrollLeft -= box.left - targetBox.left + 5
      if (targetBox.right > box.right) element.scrollLeft += targetBox.right - box.right + 5
      if (targetBox.top < box.top) element.scrollTop -= box.top - targetBox.top + 5
      if (targetBox.bottom > box.bottom) element.scrollTop += targetBox.bottom - box.bottom + 5
    }
  }

  const areaTitle = band?.label ?? (area === 'ALL' ? t('全楼层', 'Entire floor') : t(`${area} 区`, `Zone ${area}`))
  const title = `${floor} · ${areaTitle}`
  const preview = seats.every((seat) => seat.status === 'preview' || seat.status === 'blocked')
  const legend: SeatStatus[] = preview ? ['preview', 'blocked'] : ['free', 'booked', 'blocked']
  if (!preview && seats.some((seat) => seat.status === 'in_use')) legend.splice(2, 0, 'in_use')
  const seatHint = observationMode
    ? selectedSeat
      ? t(`${selectedSeat.spaceName} 号`, `Seat ${selectedSeat.spaceName}`) + ' · ' + t(...seatObservationLabel(selectedSeat))
      : t('点选座位查看当前上报', 'Select a seat to read its current device report')
    : selectedSeat
      ? t(`已选 ${selectedSeat.spaceName} 号`, `Seat ${selectedSeat.spaceName} selected`)
    : preview
      ? t('选定时段后查看可预约座位', 'Choose a time to see which seats are available')
      : band?.id === '737-758'
        ? t('737–750 为现场使用位。', 'Seats 737–750 are walk-in seats.')
        : null

  return (
    <section className="floor-map" data-compact={compact || undefined} aria-label={t(`${title}座位地图`, `${title} seat map`)}>
      {!compact && (
        <header className="floor-map__toolbar">
          <div className="floor-map__title">
            <span className="floor-map__title-icon"><Armchair size={19} aria-hidden="true" /></span>
            <div>
              <h3>{title}</h3>
              <p>{t(`${seats.length} 席`, `${seats.length} seats`)}{observationMode
                ? ` · ${t('现场信号', 'Current signals')}`
                : preview && ` · ${t('布局预览', 'Layout preview')}`}</p>
            </div>
          </div>
          <div className="floor-map__actions">
            {onOverview && (band || area !== 'ALL') && (
              <button type="button" className="floor-map__back" aria-label={t('返回整层', 'Back to floor map')} onClick={onOverview}>
                <ArrowLeft size={15} aria-hidden="true" />{t('返回整层', 'Floor map')}
              </button>
            )}
            <button type="button" className="floor-map__back" aria-label={t('查看设施', 'Find facilities')} onClick={() => onGuideChange?.(true)}>
              <MapIcon size={15} aria-hidden="true" />{t('查看设施', 'Facilities')}
            </button>
            <div className="floor-map__zoom" role="group" aria-label={t('缩放座位地图', 'Seat map zoom')}>
              <button type="button" aria-label={t('缩小', 'Zoom out')} title={t('缩小', 'Zoom out')} disabled={zoomRatio <= 1.001} onClick={() => changeZoom(Math.max(1, zoomRatio / zoomStep))}>
                <Minus size={16} aria-hidden="true" />
              </button>
              <button type="button" aria-label={t('放大', 'Zoom in')} title={t('放大', 'Zoom in')} disabled={zoomRatio >= maximumRatio} onClick={() => changeZoom(Math.min(maximumRatio, zoomRatio * zoomStep))}>
                <Plus size={16} aria-hidden="true" />
              </button>
              <button type="button" aria-label={t('显示全部座位', 'Fit all seats')} title={t('显示全部座位', 'Fit all seats')} disabled={zoomRatio <= 1.001} onClick={() => changeZoom('fit')}>
                <Maximize size={16} aria-hidden="true" />
              </button>
              <button type="button" aria-label={t('复位缩放', 'Reset zoom')} title={t('复位缩放', 'Reset zoom')} onClick={() => changeZoom('initial')}>
                <RotateCcw size={16} aria-hidden="true" />
              </button>
            </div>
          </div>
        </header>
      )}

      <div
        className="floor-map__viewport"
        ref={viewport}
        data-wide={frame.width > frame.height * 1.35 || undefined}
        data-pannable={canPan || undefined}
        data-dragging={dragging || undefined}
        onPointerDown={beginPan}
        onPointerMove={movePan}
        onPointerUp={endPan}
        onPointerCancel={endPan}
        onLostPointerCapture={endPan}
        onPointerLeave={(event) => { if (!drag.current?.active) endPan(event) }}
        onClickCapture={(event) => {
          if (event.detail > 0 && suppressClick.current) {
            event.preventDefault()
            event.stopPropagation()
            suppressClick.current = false
          }
        }}
      >
        <div className="floor-map__stage" style={compact ? undefined : { width: stageWidth || '100%', height: stageHeight || '100%' }}>
          <svg
            viewBox={viewBoxFor(frame)}
            width={compact ? '100%' : drawingWidth || '100%'}
            height={compact ? '100%' : drawingHeight || '100%'}
            preserveAspectRatio="xMidYMid meet"
            role={canExploreSeats || (onAreaChange && zones.length) ? 'group' : 'img'}
            aria-label={t(`${title}座位分布`, `${title} seating layout`)}
            aria-describedby={compact ? undefined : helpId}
          >
            {seats.map((seat) => {
              const mine = !observationMode && mineSeatIds?.has(seat.id)
              const selected = selectedId === seat.id
              const available = canExploreSeats && (observationMode || seat.status === 'free')
              const observed = seat.observationState ?? 'unknown'
              const seatState = observationMode ? observationGlyphs[observed] : seat.status
              const stateLabel = observationMode ? seatObservationLabel(seat) : statusLabels[seat.status]
              const showNumber = showNumbers || (selected && scale >= 3.1)
              const seatLabel = `${t(`${seat.area}区 ${seat.spaceName}号座位`, `Zone ${seat.area}, seat ${seat.spaceName}`)} · ${t(...stateLabel)}${mine ? ` · ${t('我的预约', 'My booking')}` : ''}`
              return (
                <g
                  key={seat.id}
                  className="floor-map__seat"
                  data-seat-id={seat.id}
                  data-status={seatState}
                  data-selected={selected || undefined}
                  transform={`translate(${seat.x} ${seat.y})`}
                  role={canExploreSeats ? 'button' : undefined}
                  tabIndex={canExploreSeats ? (focusedSeat?.id === seat.id ? 0 : -1) : undefined}
                  aria-label={canExploreSeats ? seatLabel : undefined}
                  aria-disabled={canExploreSeats && !available ? true : undefined}
                  aria-pressed={available ? selected : undefined}
                  onClick={available ? () => selectSeat(seat) : undefined}
                  onFocus={canExploreSeats ? () => setFocusId(seat.id) : undefined}
                  onKeyDown={canExploreSeats ? (event) => handleSeatKey(event, seat) : undefined}
                >
                  {!compact && <title>{seatLabel}</title>}
                  <SeatMapGlyph name={seat.spaceName} status={selected ? 'selected' : seatState} mine={mine} showNumber={showNumber} />
                </g>
              )
            })}

            {zones.map(({ zone, count, x, y }) => {
              const unit = 1 / Math.max(scale, 0.3)
              const zoneLabel = t(`${zone} 区，共 ${count} 席`, `Zone ${zone}, ${count} seats`)
              return (
                <g
                  key={zone}
                  className="floor-map__zone"
                  transform={`translate(${x} ${y}) scale(${unit})`}
                  role={onAreaChange ? 'button' : undefined}
                  tabIndex={onAreaChange ? 0 : undefined}
                  aria-label={onAreaChange ? zoneLabel : undefined}
                  onClick={onAreaChange ? () => onAreaChange(zone) : undefined}
                  onKeyDown={onAreaChange ? (event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      onAreaChange(zone)
                    }
                  } : undefined}
                >
                  <title>{zoneLabel}</title>
                  <rect x="-15" y="-10" width="30" height="20" rx="5" />
                  <text textAnchor="middle" dominantBaseline="central">{t(`${zone}区`, zone)}</text>
                </g>
              )
            })}
          </svg>
        </div>
      </div>

      {!compact && (
        <footer className="floor-map__footer">
          <ul className="floor-map__legend" aria-label={t('座位状态图例', 'Seat map legend')}>
            {observationMode ? observationLegend.map((state) => (
              <li key={state}><SeatMapLegendIcon status={observationGlyphs[state]} />{t(...observationLabels[state])}</li>
            )) : legend.map((status) => (
              <li key={status}><SeatMapLegendIcon status={status} />{t(...statusLabels[status])}</li>
            ))}
            {selectedSeat && <li><SeatMapLegendIcon status="selected" />{observationMode ? t('查看中', 'Inspecting') : t('已选', 'Selected')}</li>}
            {!observationMode && hasMine && <li><SeatMapLegendIcon status="mine" />{t('我的预约', 'My booking')}</li>}
          </ul>
          <div className="floor-map__help" id={helpId}>
            {seatHint && <p aria-live="polite" data-selection={Boolean(selectedSeat) || undefined}>{seatHint}</p>}
            {!showNumbers && !preview && <p>{t('放大查看座位编号', 'Zoom in to read seat numbers')}</p>}
            {canPan && <p className="floor-map__pan-hint"><Hand size={13} aria-hidden="true" />{t('拖动查看其他座位', 'Drag to see more seats')}</p>}
            {canExploreSeats && <span className="sr-only">{observationMode
              ? t('用方向键移动，按回车查看设备信号。', 'Use the arrow keys to move and Enter to read a seat signal.')
              : t('用方向键移动，按回车选择可预约座位。', 'Use the arrow keys to move and Enter to select an available seat.')}</span>}
          </div>
        </footer>
      )}
    </section>
  )
}

function mapEntryPoint(seats: Seat[], frame: ReturnType<typeof floorMapFrame>, size: { width: number; height: number }, scale: number): Point {
  const center = { x: frame.x + frame.width / 2, y: frame.y + frame.height / 2 }
  if (!scale || size.width >= 600 || frame.width * scale <= size.width) return center

  // On narrow screens, start over a useful group of seats when the centre lies between rows.
  const halfWidth = Math.min(frame.width, size.width / scale) / 2
  const halfHeight = Math.min(frame.height, size.height / scale) / 2
  let best = center
  let bestCount = -1
  let bestDistance = Infinity
  for (const candidate of [center, ...seats]) {
    const x = Math.max(frame.x + halfWidth, Math.min(candidate.x, frame.x + frame.width - halfWidth))
    const y = Math.max(frame.y + halfHeight, Math.min(candidate.y, frame.y + frame.height - halfHeight))
    const count = seats.filter((seat) => Math.abs(seat.x - x) <= halfWidth - 3.2 && Math.abs(seat.y - y) <= halfHeight - 3.2).length
    const distance = Math.hypot(x - center.x, y - center.y)
    if (count > bestCount || (count === bestCount && distance < bestDistance)) {
      best = { x, y }
      bestCount = count
      bestDistance = distance
    }
  }
  return best
}

function closestSeat(seats: Seat[], center: Point, availableOnly = false) {
  let closest: Seat | undefined
  let distance = Infinity
  for (const seat of seats) {
    if (availableOnly && seat.status !== 'free') continue
    const next = (seat.x - center.x) ** 2 + (seat.y - center.y) ** 2
    if (next < distance) {
      distance = next
      closest = seat
    }
  }
  return closest
}

function nearestSeat(seats: Seat[], current: Seat, key: string) {
  const direction: Record<string, readonly [number, number]> = {
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
  }
  const vector = direction[key]
  if (!vector) return undefined
  const [axisX, axisY] = vector
  let best: Seat | undefined
  let bestScore = Infinity
  for (const seat of seats) {
    const dx = seat.x - current.x
    const dy = seat.y - current.y
    const along = dx * axisX + dy * axisY
    if (along < 1) continue
    const across = dx * axisY - dy * axisX
    const score = Math.hypot(along, across * 2.4)
    if (score < bestScore) {
      best = seat
      bestScore = score
    }
  }
  return best
}
