import { ArrowDown, ArrowUpDown, Footprints, Map, Minus, Plus, Toilet } from 'lucide-react'
import { useId, useState, type CSSProperties } from 'react'
import { floorMapFrame } from '../data/floorBounds'
import {
  GUIDE_BANDS, GUIDE_LANDMARKS, guideImages, isSeatInGuideBand,
  type FacilityFilter, type GuideBand,
} from '../data/floorGuide'
import { siteMedia } from '../data/site'
import { useLanguage, type Language } from '../i18n'
import type { FloorId, Seat } from '../types'
import './floorMap.css'

interface GuideBannerProps {
  floor: FloorId
  customSeats?: Seat[]
  area?: string
  band?: GuideBand
  selectedSeat?: Seat
  facility?: FacilityFilter
  onFacilityChange?: (facility?: FacilityFilter) => void
  onFloorChange?: (floor: FloorId, facility?: FacilityFilter) => void
  onBandChange?: (band: GuideBand) => void
  onAreaChange?: (area: string) => void
}

const facilityKinds = [
  { kind: 'lifts', name: ['电梯', 'Elevators'], pin: ['电梯', 'Lift'], icon: ArrowUpDown },
  { kind: 'restrooms', name: ['卫生间', 'Restrooms'], pin: ['卫生间', 'WC'], icon: Toilet },
  { kind: 'stairs', name: ['楼梯', 'Stairs'], pin: ['楼梯', 'Stairs'], icon: Footprints },
] as const

function mapPosition(floor: FloorId, [x, y]: readonly [number, number]): CSSProperties {
  const { origin, size } = guideImages[floor]
  return {
    left: `clamp(var(--badge-edge), ${100 * (x - origin[0]) / size[0]}%, calc(100% - var(--badge-edge)))`,
    top: `${100 * (y - origin[1]) / size[1]}%`,
  }
}

function DemoGuide({
  floor,
  area,
  band,
  selectedSeat,
  facility,
  onFacilityChange,
  onFloorChange,
  onBandChange,
  onAreaChange,
}: GuideBannerProps) {
  const { t } = useLanguage()
  const [localFacility, setLocalFacility] = useState<FacilityFilter | undefined>()
  const [selectedLandmark, setSelectedLandmark] = useState<string | null>(null)
  const [zoomed, setZoomed] = useState(false)
  const filter = onFacilityChange ? facility : facility ?? localFacility
  const bands = GUIDE_BANDS[floor]
  const visible = GUIDE_LANDMARKS[floor].filter((item) => !filter || item.kind === filter)
  const active = visible.find((item) => item.id === selectedLandmark) ?? (filter ? visible[0] : undefined)
  const pickedBands = selectedSeat
    ? bands.filter((item) => isSeatInGuideBand(selectedSeat, item))
    : band ? [band]
      : bands.filter((item) => area !== 'ALL' && area && item.areas.includes(area))

  function changeFacility(next?: FacilityFilter) {
    setSelectedLandmark(null)
    setLocalFacility(next)
    onFacilityChange?.(next)
  }

  function openBand(item: GuideBand) {
    if (onBandChange) onBandChange(item)
    else if (item.areas.length === 1) onAreaChange?.(item.areas[0])
  }

  const canOpenBand = Boolean(onBandChange || onAreaChange)
  const imageSize = guideImages[floor].size
  const imageViewBox = `${guideImages[floor].origin.join(' ')} ${imageSize.join(' ')}`
  const nearbyBands = bands.filter((item) => active?.nearby.includes(item.id))
  const unavailableRestrooms = floor === '5F' && filter === 'restrooms'

  return (
    <section className="floor-facilities" aria-label={t(`${floor} 楼层设施导览`, `${floor} facilities and study areas`)}>
      <div className="floor-facilities__layout">
        <div className="floor-facilities__tools">
          <h4>{t('查找设施', 'Find a facility')}</h4>
          <div className="floor-facilities__filters" role="group" aria-label={t('设施类型', 'Facility type')}>
            <button type="button" aria-pressed={!filter} onClick={() => changeFacility()}>
              <Map size={15} aria-hidden="true" />{t('全部', 'All')}
            </button>
            {facilityKinds.map(({ kind, name, icon: Icon }) => (
              <button key={kind} type="button" aria-pressed={filter === kind} onClick={() => changeFacility(kind)}>
                <Icon size={16} aria-hidden="true" />{t(name[0], name[1])}
              </button>
            ))}
          </div>
        </div>

        <figure className="floor-facilities__figure">
          <div className="floor-facilities__map-header">
            <p>{t('点击编号区域，打开座位图', 'Select a numbered area to open its seat map')}</p>
            <button
              type="button"
              aria-label={zoomed ? t('缩小楼层导览', 'Zoom out of floor guide') : t('放大楼层导览', 'Zoom in on floor guide')}
              aria-pressed={zoomed}
              onClick={() => setZoomed(!zoomed)}
            >
              {zoomed ? <Minus size={18} aria-hidden="true" /> : <Plus size={18} aria-hidden="true" />}
            </button>
          </div>
          <div className="floor-facilities__viewer" data-zoomed={zoomed || undefined}>
            <div className="floor-facilities__image" style={{ aspectRatio: `${imageSize[0]} / ${imageSize[1]}` }}>
              <DemoDrawing floor={floor} viewBox={imageViewBox} />
              <svg className="floor-facilities__hotspots" viewBox={imageViewBox} aria-hidden="true">
                {bands.map((item) => {
                  const available = Boolean(onBandChange || (onAreaChange && item.areas.length === 1))
                  return (
                    <path
                      key={item.id}
                      d={item.hotspot}
                      data-band={item.id}
                      data-marked={pickedBands.some((entry) => entry.id === item.id) || undefined}
                      role={available ? 'button' : undefined}
                      onClick={available ? () => openBand(item) : undefined}
                    />
                  )
                })}
              </svg>
              <svg className="floor-facilities__leader-lines" viewBox={imageViewBox} aria-hidden="true">
                {visible.map(({ id, kind, anchor, badge }) => (
                  <g key={id} data-kind={kind}>
                    <line x1={anchor[0]} y1={anchor[1]} x2={badge[0]} y2={badge[1]} />
                    <circle cx={anchor[0]} cy={anchor[1]} r="5" />
                  </g>
                ))}
              </svg>

              {bands.map((item) => {
                const highlighted = pickedBands.some((entry) => entry.id === item.id)
                const label = t(`查看 ${item.label} 座位图`, `Open seat map for ${item.label}`)
                const style = mapPosition(floor, item.anchor)
                const available = Boolean(onBandChange || (onAreaChange && item.areas.length === 1))
                return available ? (
                  <button
                    key={item.id}
                    type="button"
                    className="floor-facilities__band"
                    style={style}
                    data-marked={highlighted || undefined}
                    aria-label={label}
                    onClick={() => openBand(item)}
                  >
                    {item.label}
                  </button>
                ) : (
                  <span key={item.id} className="floor-facilities__band" style={style} data-marked={highlighted || undefined}>
                    {item.label}
                  </span>
                )
              })}

              {visible.map((item) => {
                const kind = facilityKinds.find((entry) => entry.kind === item.kind)!
                const Icon = kind.icon
                return (
                  <button
                    key={item.id}
                    type="button"
                    className="floor-facilities__pin"
                    style={mapPosition(floor, item.badge)}
                    data-kind={item.kind}
                    aria-pressed={active?.id === item.id}
                    aria-label={t(...item.name)}
                    onClick={() => setSelectedLandmark(item.id)}
                  >
                    <Icon size={13} aria-hidden="true" />
                    <span>{t(kind.pin[0], kind.pin[1])}</span>
                  </button>
                )
              })}
            </div>
          </div>
          <figcaption>{t('原创楼层示意 · 座位位置与编号为合成数据', 'Original floor schematic · Synthetic seat positions and numbers')}</figcaption>
        </figure>

        <div className="floor-facilities__detail" aria-live="polite">
          {pickedBands.length > 0 && (
            <p className="floor-facilities__location">
              {selectedSeat
                ? t(`座位 ${selectedSeat.spaceName} · 图中 ${pickedBands[0].label}`, `Seat ${selectedSeat.spaceName} · area ${pickedBands[0].label} on the guide`)
                : t(`当前区域 · ${pickedBands.map((item) => item.label).join(' / ')}`, `Current area · ${pickedBands.map((item) => item.label).join(' / ')}`)}
            </p>
          )}

          {unavailableRestrooms ? (
            <div className="floor-facilities__spot">
              <strong>{t('请到四层使用卫生间', 'Restrooms are on floor 4')}</strong>
              <p>{t('四层图上标有电梯厅旁和楼层南侧的卫生间。', 'The floor 4 schematic shows restrooms beside the elevator lobby and on the south side.')}</p>
              {onFloorChange && (
                <button type="button" className="floor-facilities__shortcut" onClick={() => {
                  setSelectedLandmark(null)
                  setLocalFacility('restrooms')
                  onFloorChange('4F', 'restrooms')
                }}>
                  <ArrowDown size={15} aria-hidden="true" />{t('查看四层卫生间', 'Show floor 4 restrooms')}
                </button>
              )}
            </div>
          ) : filter === 'escalators' ? (
            <div className="floor-facilities__spot">
              <strong>{t('扶梯位置未确认', 'Escalator location unconfirmed')}</strong>
              <p>{t('示意图标出了楼梯和电梯。点上方设施类别可查看已标注的位置。', 'The guide identifies stairs and elevators. Use the facility buttons to see their marked locations.')}</p>
            </div>
          ) : active ? (
            <div className="floor-facilities__spot">
              <strong>{t(...active.name)}</strong>
              <p>{t(...active.location)}</p>
              {nearbyBands.length > 0 && canOpenBand && (
                <div className="floor-facilities__nearby">
                  <span>{t('附近座位图', 'Nearby seat maps')}</span>
                  {nearbyBands.map((item) => (
                    <button key={item.id} type="button" onClick={() => openBand(item)}>{item.label}</button>
                  ))}
                </div>
              )}
              {filter && visible.length > 1 && (
                <div className="floor-facilities__locations">
                  {visible.filter((item) => item.id !== active.id).map((item) => (
                    <button key={item.id} type="button" onClick={() => setSelectedLandmark(item.id)}>{t(...item.name)}</button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="floor-facilities__spot">
              <strong>{t('用地标找位置', 'Find your bearings')}</strong>
              <p>{t('点图上的设施标记查看位置和附近座位。', 'Select a facility on the guide to see its location and nearby seating.')}</p>
              {floor === '5F' && (
                <button type="button" className="floor-facilities__shortcut" onClick={() => changeFacility('restrooms')}>
                  <Toilet size={15} aria-hidden="true" />{t('卫生间在四层', 'Restrooms are on floor 4')}
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  )
}


function DemoDrawing({ floor, viewBox }: { floor: FloorId; viewBox: string }) {
  const patternId = useId()
  const { size } = guideImages[floor]
  return (
    <svg className="floor-facilities__drawing" viewBox={viewBox} aria-hidden="true">
      <defs>
        <pattern id={patternId} width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <path d="M0 0V10" stroke="#ccd4c8" strokeWidth="3" />
        </pattern>
      </defs>
      <rect x="30" y="29" width={size[0] - 60} height={size[1] - 58} rx="25" fill="#fffefa" stroke="#b9c4b7" strokeWidth="2" />
      {floor === '4F' ? (
        <>
          <rect x="401" y="229" width="144" height="297" rx="19" fill={`url(#${patternId})`} stroke="#d2dace" />
          <rect x="289" y="517" width="104" height="48" rx="8" fill="#e5ebe1" />
        </>
      ) : (
        <rect x="428" y="77" width="88" height="135" rx="13" fill={`url(#${patternId})`} stroke="#d2dace" />
      )}
      {GUIDE_BANDS[floor].map((band, index) => (
        <g key={band.id}>
          <path d={band.hotspot} fill={index % 3 === 0 ? '#ede6d5' : index % 3 === 1 ? '#dcebe2' : '#e7eee5'} stroke="#bacdc1" strokeWidth="1.5" />
          {band.points.map(({ x, y }) => <rect key={`${x},${y}`} x={x - 1.7} y={y - 1.7} width="3.4" height="3.4" rx="0.8" fill="#6d8c7a" opacity=".75" />)}
        </g>
      ))}
    </svg>
  )
}

function ConfiguredGuide({ floor, seats, selectedSeat, onAreaChange }: {
  floor: FloorId
  seats: Seat[]
  selectedSeat?: Seat
  onAreaChange?: (area: string) => void
}) {
  const { language, t } = useLanguage()
  const [zoomed, setZoomed] = useState(false)
  const frame = floorMapFrame(floor, 'ALL', seats)
  const areas = [...new Set(seats.map((seat) => seat.area))].sort()
  const guide = siteMedia.guide[floor]

  return (
    <div className="floor-facilities floor-facilities--configured">
      <figure className="floor-facilities__figure">
        <div className="floor-facilities__map-header">
          <p>{t('按分区打开座位图', 'Open the seat map by zone')}</p>
          <button
            type="button"
            aria-label={zoomed ? t('缩小楼层导览', 'Zoom out of floor guide') : t('放大楼层导览', 'Zoom in on floor guide')}
            aria-pressed={zoomed}
            onClick={() => setZoomed(!zoomed)}
          >
            {zoomed ? <Minus size={18} aria-hidden="true" /> : <Plus size={18} aria-hidden="true" />}
          </button>
        </div>
        {seats.length > 0 ? (
          <>
            <div className="floor-facilities__viewer" data-zoomed={zoomed || undefined}>
              <div className="floor-facilities__image floor-facilities__layout-drawing">
                <svg viewBox={`${frame.x} ${frame.y} ${frame.width} ${frame.height}`} role="img" aria-label={t(`${floor} 的现场座位分布`, `Configured seat positions on ${floor}`)}>
                  {seats.map((seat) =>
                    <circle key={seat.id} cx={seat.x} cy={seat.y} r={seat.id === selectedSeat?.id ? 6 : 2.4} fill={seat.id === selectedSeat?.id ? '#b87323' : '#5d8873'} />,
                  )}
                </svg>
              </div>
            </div>
            {selectedSeat && <figcaption>{t(`座位 ${selectedSeat.spaceName} · ${selectedSeat.area} 区`, `Seat ${selectedSeat.spaceName} · Zone ${selectedSeat.area}`)}</figcaption>}
          </>
        ) : <p className="floor-facilities__configured-empty">{t('暂无楼层座位数据。', 'No floor seats are available to display.')}</p>}
      </figure>
      {onAreaChange && areas.length > 0 && (
        <div className="floor-facilities__nearby" role="group" aria-label={t('座位分区', 'Seat zones')}>
          {areas.map((area) => <button key={area} type="button" onClick={() => onAreaChange(area)}>{t(`${area} 区`, `Zone ${area}`)}</button>)}
        </div>
      )}
      {(guide.zh || guide.en || guide.shared) && (
        <ConfiguredGuideMedia key={language} floor={floor} language={language} />
      )}
    </div>
  )
}

function ConfiguredGuideMedia({ floor, language }: { floor: FloorId; language: Language }) {
  const { t } = useLanguage()
  const guide = siteMedia.guide[floor]
  const images = [...new Set([guide[language], guide.shared].filter(Boolean))]
  const [attempt, setAttempt] = useState(0)
  const [loaded, setLoaded] = useState(false)
  const image = images[attempt]
  const status = attempt > 0
    ? t('设施导览图片加载失败。', 'The facility guide image could not be loaded.')
    : t('暂无中文版设施导览。', 'An English facility guide is unavailable.')

  return (
    <>
      {image && (
        <figure className="floor-facilities__figure floor-facilities__configured-media" hidden={!loaded}>
          <img
            key={image}
            src={image}
            alt={t(`${floor} 设施导览图`, `Facility guide for ${floor}`)}
            onLoad={() => setLoaded(true)}
            onError={() => {
              setLoaded(false)
              setAttempt(attempt + 1)
            }}
          />
          <figcaption>{t('场地方提供的设施导览', 'Facility guide supplied by the venue')}</figcaption>
        </figure>
      )}
      <p className="floor-facilities__configured-empty" role="status" hidden={Boolean(image)}>{!image && status}</p>
    </>
  )
}

export function GuideBanner({ customSeats, ...props }: GuideBannerProps) {
  return customSeats
    ? <ConfiguredGuide key={props.floor} floor={props.floor} seats={customSeats} selectedSeat={props.selectedSeat} onAreaChange={props.onAreaChange} />
    : <DemoGuide {...props} />
}
