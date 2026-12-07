import type { BilingualText } from '../i18n'
import type { ObservationState, Seat } from '../types'

export const observationLabels: Record<ObservationState, BilingualText> = {
  person_present: ['检测到有人在座', 'Person detected'],
  items_only: ['检测到座位仅有物品', 'Items detected'],
  vacant: ['检测到座位无人', 'Seat detected vacant'],
  unknown: ['现场信号未知', 'Current signal unknown'],
}

export function seatObservationLabel(seat?: Pick<Seat, 'observationState' | 'monitoringState'>): BilingualText {
  if (seat?.monitoringState === 'uncovered') return ['座位未接入监测', 'Seat not monitored']
  if (seat?.monitoringState === 'offline') return ['设备信号离线', 'Device signal offline']
  return observationLabels[seat?.observationState ?? 'unknown']
}
