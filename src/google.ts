import type { CalendarEvent } from '@screenly/edge-apps'
import { getDayKey } from './schedule.js'

interface GoogleEventTime {
  date?: string
  dateTime?: string
}

export interface GoogleEvent {
  id?: string
  colorId?: string
  status?: string
  summary?: string
  start: GoogleEventTime
  end: GoogleEventTime
}

export interface GoogleEventsResponse {
  items?: GoogleEvent[]
  nextPageToken?: string
}

const MS_PER_MINUTE = 60 * 1000
const MS_PER_HOUR = 60 * MS_PER_MINUTE

/** How far the timezone's wall clock is ahead of UTC at a given instant. */
function offsetAt(instant: number, timeZone: string): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
      .formatToParts(new Date(instant))
      .map(({ type, value }) => [type, Number(value)]),
  )
  const wallClock = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  )
  return wallClock - Math.floor(instant / 1000) * 1000
}

/**
 * The first moment of an all-day date (`YYYY-MM-DD`) in the screen's
 * timezone. `new Date('2025-02-20')` would be UTC midnight, which falls on the
 * previous day anywhere west of UTC and would file the event under that day.
 */
export function zonedMidnight(date: string, timeZone: string): Date {
  const utcMidnight = Date.parse(`${date}T00:00:00Z`)

  // The offset at UTC midnight can be from before a clock change at local
  // midnight, so look it up again at the instant the first guess lands on
  const guess = utcMidnight - offsetAt(utcMidnight, timeZone)
  let start = utcMidnight - offsetAt(guess, timeZone)

  // Where the clocks jump forward at midnight, midnight never happens and the
  // day starts at the jump: find it to the minute
  if (getDayKey(new Date(start), timeZone) !== date) {
    let before = start
    let after = start + 3 * MS_PER_HOUR
    while (after - before > MS_PER_MINUTE) {
      const middle = before + Math.floor((after - before) / 2)
      if (getDayKey(new Date(middle), timeZone) === date) after = middle
      else before = middle
    }
    start = after - (after % MS_PER_MINUTE)
  }

  return new Date(start)
}

function toInstant(time: GoogleEventTime, timeZone: string): Date {
  if (time.date) return zonedMidnight(time.date, timeZone)
  return new Date(time.dateTime as string)
}

export interface GoogleCalendarEvent extends CalendarEvent {
  colorId?: string
}

export function toCalendarEvent(
  item: GoogleEvent,
  timeZone: string,
): GoogleCalendarEvent {
  return {
    id: item.id,
    colorId: item.colorId,
    title: item.summary || 'Busy',
    startTime: toInstant(item.start, timeZone).toISOString(),
    endTime: toInstant(item.end, timeZone).toISOString(),
    isAllDay: Boolean(item.start.date),
  }
}
