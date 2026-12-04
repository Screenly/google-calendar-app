import { MAX_HORIZON_DAYS } from './schedule.js'
import {
  toCalendarEvent,
  type GoogleCalendarEvent,
  type GoogleEventsResponse,
} from './google.js'

const MS_PER_DAY = 24 * 60 * 60 * 1000
const PAGE_SIZE = 250
const MAX_PAGES = 10

export class GoogleApiError extends Error {
  constructor(readonly status: number) {
    super(
      `Failed to fetch calendar events from Google Calendar API (${status})`,
    )
    this.name = 'GoogleApiError'
  }
}

/** The access token was rejected, so a fresh one is worth asking for. */
export function isAuthError(error: unknown): boolean {
  return error instanceof GoogleApiError && error.status === 401
}

export interface DateRange {
  start: Date
  end: Date
}

/**
 * From now until the furthest range the agenda can show. Narrowing to the
 * selected range happens when rendering, so a tick past midnight never needs a
 * refetch to pick up the new day.
 */
export function upcomingRange(): DateRange {
  const now = Date.now()
  return {
    start: new Date(now),
    end: new Date(now + MAX_HORIZON_DAYS * MS_PER_DAY),
  }
}

/** Every event overlapping the range, recurring ones expanded. */
export const fetchCalendarEventsFromGoogleAPI = async (
  accessToken: string,
  timeZone: string,
  calendarId: string,
  range: DateRange = upcomingRange(),
): Promise<GoogleCalendarEvent[]> => {
  const encodedCalendarId = encodeURIComponent(calendarId || 'primary')
  const params = new URLSearchParams({
    timeMin: range.start.toISOString(),
    timeMax: range.end.toISOString(),
    singleEvents: 'true',
    orderBy: 'startTime',
    maxResults: String(PAGE_SIZE),
  })

  const events: GoogleCalendarEvent[] = []

  for (let page = 0; page < MAX_PAGES; page++) {
    const response = await fetch(
      `https://www.googleapis.com/calendar/v3/calendars/${encodedCalendarId}/events?${params}`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
    )

    if (!response.ok) throw new GoogleApiError(response.status)

    const data: GoogleEventsResponse = await response.json()

    for (const item of data.items ?? []) {
      if (item.status === 'cancelled') continue
      events.push(toCalendarEvent(item, timeZone))
    }

    if (!data.nextPageToken) return events
    params.set('pageToken', data.nextPageToken)
  }

  // Events come soonest first, so what is left out is the furthest away
  console.warn(
    `Showing the first ${events.length} events: the calendar has more than ${MAX_PAGES} pages in range`,
  )

  return events
}
