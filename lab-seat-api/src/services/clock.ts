import { REPLAY_ENABLED } from '../config.js'

let replayTime: number | undefined

export function operationalNow(): Date {
  return new Date(replayTime ?? Date.now())
}

export function moveReplayClock(now: Date): boolean {
  if (!REPLAY_ENABLED || !Number.isFinite(now.getTime()) || (replayTime !== undefined && now.getTime() < replayTime)) {
    return false
  }
  replayTime = now.getTime()
  return true
}
