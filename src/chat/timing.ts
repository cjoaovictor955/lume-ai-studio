import {locale} from '../ui/i18n.ts'

// Both the live clock and final duration use the same monotonic time base.
export function duration(ms: number) {
  const units = 100
  const ticks = Math.floor(Math.max(0, ms) / (1000 / units))
  const seconds = Math.floor(ticks / units)
  const whole = seconds < 60 ? seconds : Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
  return whole + (locale()==='en'?'.':',') + String(ticks % units).padStart(2, '0') + (seconds < 60 ? ' s' : '')
}
