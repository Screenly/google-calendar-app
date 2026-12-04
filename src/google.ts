import type { CalendarEvent } from '@screenly/edge-apps'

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

/**
 * Midnight at the start of an all-day date (`YYYY-MM-DD`) in the screen's
 * timezone. `new Date('2025-02-20')` would be UTC midnight, which falls on the
 * previous day anywhere west of UTC and would file the event under that day.
 */
export function zonedMidnight(date: string, timeZone: string): Date {
  const utcMidnight = new Date(`${date}T00:00:00Z`)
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
      .formatToParts(utcMidnight)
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
  const offset = wallClock - utcMidnight.getTime()
  return new Date(utcMidnight.getTime() - offset)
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
