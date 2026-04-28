import {
  startOfDay,
  endOfDay,
  startOfWeek,
  endOfWeek,
  startOfMonth,
  endOfMonth,
  getHours,
} from 'date-fns'
import { toZonedTime, fromZonedTime } from 'date-fns-tz'

export const TUNISIA_TZ = 'Africa/Tunis'

export function nowInTunisia(date: Date = new Date()): Date {
  return toZonedTime(date, TUNISIA_TZ)
}

export function startOfDayTunisia(date: Date = new Date()): Date {
  return fromZonedTime(startOfDay(toZonedTime(date, TUNISIA_TZ)), TUNISIA_TZ)
}

export function endOfDayTunisia(date: Date = new Date()): Date {
  return fromZonedTime(endOfDay(toZonedTime(date, TUNISIA_TZ)), TUNISIA_TZ)
}

export function startOfWeekTunisia(date: Date = new Date()): Date {
  return fromZonedTime(
    startOfWeek(toZonedTime(date, TUNISIA_TZ), { weekStartsOn: 1 }),
    TUNISIA_TZ,
  )
}

export function endOfWeekTunisia(date: Date = new Date()): Date {
  return fromZonedTime(
    endOfWeek(toZonedTime(date, TUNISIA_TZ), { weekStartsOn: 1 }),
    TUNISIA_TZ,
  )
}

export function startOfMonthTunisia(date: Date = new Date()): Date {
  return fromZonedTime(startOfMonth(toZonedTime(date, TUNISIA_TZ)), TUNISIA_TZ)
}

export function endOfMonthTunisia(date: Date = new Date()): Date {
  return fromZonedTime(endOfMonth(toZonedTime(date, TUNISIA_TZ)), TUNISIA_TZ)
}

export function tunisiaHour(date: Date = new Date()): number {
  return getHours(toZonedTime(date, TUNISIA_TZ))
}
