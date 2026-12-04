import type {
  DailyCalendarView,
  ScheduleCalendarView,
  WeeklyCalendarView,
} from '@screenly/edge-apps/components'
import {
  getCalendarDateRange,
  getSettingWithDefault,
  initCalendarApp,
  setupTheme,
} from '@screenly/edge-apps'
import type { CalendarEvent } from '@screenly/edge-apps'
import { withAccessToken } from './auth.js'
import type { Display } from './display.js'
import { fetchCalendarColors, getEventBackgroundColor } from './colors.js'
import { fetchCalendarEventsFromGoogleAPI } from './events.js'

type ClassicView = ScheduleCalendarView | WeeklyCalendarView | DailyCalendarView

const VIEW_IDS = {
  schedule: 'schedule-calendar',
  weekly: 'weekly-calendar',
  daily: 'daily-calendar',
} as const

async function fetchColors(token: string) {
  try {
    return await fetchCalendarColors(token)
  } catch (error) {
    console.warn('Failed to fetch calendar colors, using defaults:', error)
    return null
  }
}

/**
 * The original Google Calendar layout: a schedule list or a daily or weekly
 * time grid, with each event in its Google Calendar colour.
 */
export async function startClassic(display: Display): Promise<void> {
  setupTheme()

  const calendarId = getSettingWithDefault('calendar_id', 'primary')
  const activeEl = document.getElementById(
    VIEW_IDS[display.range],
  ) as ClassicView
  activeEl.classList.add('active')

  // The grids show the whole day, week or month, including what has passed
  await initCalendarApp(activeEl, (timezone) =>
    withAccessToken(async (token): Promise<CalendarEvent[]> => {
      const { startDate, endDate } = getCalendarDateRange(timezone)
      const [events, colors] = await Promise.all([
        fetchCalendarEventsFromGoogleAPI(token, timezone, calendarId, {
          start: startDate,
          end: endDate,
        }),
        fetchColors(token),
      ])
      return events.map((event) => ({
        ...event,
        backgroundColor: getEventBackgroundColor(event.colorId, colors),
      }))
    }),
  )
}
