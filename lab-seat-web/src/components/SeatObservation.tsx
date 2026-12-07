import { Radio } from 'lucide-react'
import { seatObservationLabel } from '../data/observations'
import { useLanguage } from '../i18n'
import { timestampLabel } from '../pages/booking'
import type { Seat } from '../types'

export function SeatObservation({ seat, configured }: {
  seat?: Pick<Seat, 'observationState' | 'observedAt' | 'holdReason' | 'monitoringState'>
  configured?: boolean
}) {
  const { language, t } = useLanguage()
  const state = seat?.observationState ?? 'unknown'
  const observedAt = seat?.observedAt
  return (
    <div className="booking-observation" data-state={state} aria-live="polite">
      <Radio aria-hidden="true" />
      <div>
        <h3>{t('现场信号', 'Current seat signal')}</h3>
        <strong>{t(...seatObservationLabel(seat))}</strong>
        {state === 'unknown' && (
          <p>{seat?.monitoringState === 'uncovered'
            ? t('可按时段预约。此座位没有视觉缺席处罚。', 'Time-slot bookings remain available. This seat has no vision-based penalties.')
            : seat?.monitoringState === 'offline'
              ? t('当前缺少设备报告，暂停依据设备信号处理。', 'Device-based decisions are paused while reports are unavailable.')
              : configured === false
                ? t('设备监测未启用。', 'Device monitoring is disabled.')
                : t('当前缺少可用的设备上报。', 'A usable device report is currently unavailable.')}</p>
        )}
        {seat?.holdReason === 'items_only' && <p>{t('物品待清理，现场座位暂时保留。', 'The seat is held until the items are cleared.')}</p>}
        {seat?.holdReason === 'person_present' && <p>{t('座位仍有人，现场暂不开放。', 'The seat is held while someone is present.')}</p>}
        {state !== 'unknown' && observedAt && (
          <p>{t('设备上报于', 'Reported')} <time dateTime={observedAt}>{timestampLabel(observedAt, language)}</time></p>
        )}
      </div>
    </div>
  )
}
