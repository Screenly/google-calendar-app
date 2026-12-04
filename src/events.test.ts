import {
  afterEach,
  beforeEach,
  describe,
  expect,
  mock,
  spyOn,
  test,
} from 'bun:test'
import {
  fetchCalendarEventsFromGoogleAPI,
  GoogleApiError,
  isAuthError,
} from './events'

const NOW = new Date('2025-02-19T21:20:00Z')
const TIMEZONE = 'America/New_York'

const realFetch = globalThis.fetch
const realDateNow = Date.now

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function mockFetch(...responses: Response[]) {
  const fn = mock(async () => {
    const next = responses.shift()
    if (!next) throw new Error('Unexpected fetch')
    return next
  })
  globalThis.fetch = fn as unknown as typeof fetch
  return fn
}

function requestedUrl(fn: ReturnType<typeof mockFetch>, call = 0): URL {
  return new URL(fn.mock.calls[call][0] as unknown as string)
}

const timed = (summary: string, start: string, end: string) => ({
  id: summary,
  summary,
  start: { dateTime: start },
  end: { dateTime: end },
})

beforeEach(() => {
  Date.now = () => NOW.getTime()
})

afterEach(() => {
  globalThis.fetch = realFetch
  Date.now = realDateNow
})

describe('fetchCalendarEventsFromGoogleAPI', () => {
  test('asks for expanded events from now to 30 days ahead, with the token', async () => {
    const fn = mockFetch(jsonResponse({ items: [] }))

    await fetchCalendarEventsFromGoogleAPI('token-1', TIMEZONE, 'primary')

    const url = requestedUrl(fn)
    expect(url.pathname).toBe('/calendar/v3/calendars/primary/events')
    expect(url.searchParams.get('timeMin')).toBe('2025-02-19T21:20:00.000Z')
    expect(url.searchParams.get('timeMax')).toBe('2025-03-21T21:20:00.000Z')
    expect(url.searchParams.get('singleEvents')).toBe('true')
    expect(url.searchParams.get('orderBy')).toBe('startTime')

    const init = fn.mock.calls[0][1] as unknown as RequestInit
    expect(init.headers).toEqual({ Authorization: 'Bearer token-1' })
  })

  test('encodes calendar ids and falls back to primary when blank', async () => {
    const fn = mockFetch(
      jsonResponse({ items: [] }),
      jsonResponse({ items: [] }),
    )

    await fetchCalendarEventsFromGoogleAPI(
      't',
      TIMEZONE,
      'abc#x@group.calendar.google.com',
    )
    await fetchCalendarEventsFromGoogleAPI('t', TIMEZONE, '')

    expect(fn.mock.calls[0][0] as unknown as string).toContain(
      '/calendars/abc%23x%40group.calendar.google.com/events?',
    )
    expect(requestedUrl(fn, 1).pathname).toBe(
      '/calendar/v3/calendars/primary/events',
    )
  })

  test('follows nextPageToken across pages', async () => {
    const fn = mockFetch(
      jsonResponse({
        items: [timed('A', '2025-02-20T14:00:00Z', '2025-02-20T15:00:00Z')],
        nextPageToken: 'page-2',
      }),
      jsonResponse({
        items: [timed('B', '2025-02-21T14:00:00Z', '2025-02-21T15:00:00Z')],
      }),
    )

    const events = await fetchCalendarEventsFromGoogleAPI(
      't',
      TIMEZONE,
      'primary',
    )

    expect(events.map((event) => event.title)).toEqual(['A', 'B'])
    expect(fn).toHaveBeenCalledTimes(2)
    expect(requestedUrl(fn, 1).searchParams.get('pageToken')).toBe('page-2')
  })
})

describe('fetchCalendarEventsFromGoogleAPI responses', () => {
  test('skips cancelled events and handles a response with no items', async () => {
    mockFetch(
      jsonResponse({
        items: [
          {
            ...timed('Gone', '2025-02-20T14:00:00Z', '2025-02-20T15:00:00Z'),
            status: 'cancelled',
          },
          timed('Kept', '2025-02-20T16:00:00Z', '2025-02-20T17:00:00Z'),
        ],
      }),
    )
    const events = await fetchCalendarEventsFromGoogleAPI(
      't',
      TIMEZONE,
      'primary',
    )
    expect(events.map((event) => event.title)).toEqual(['Kept'])

    mockFetch(jsonResponse({ kind: 'calendar#events' }))
    expect(
      await fetchCalendarEventsFromGoogleAPI('t', TIMEZONE, 'primary'),
    ).toEqual([])
  })

  test('throws an auth error on 401 and a plain API error otherwise', async () => {
    mockFetch(jsonResponse({ error: {} }, 401))
    const unauthorized = await fetchCalendarEventsFromGoogleAPI(
      't',
      TIMEZONE,
      'primary',
    ).catch((error) => error)
    expect(unauthorized).toBeInstanceOf(GoogleApiError)
    expect(isAuthError(unauthorized)).toBe(true)

    mockFetch(jsonResponse({ error: {} }, 404))
    const notFound = await fetchCalendarEventsFromGoogleAPI(
      't',
      TIMEZONE,
      'primary',
    ).catch((error) => error)
    expect(notFound.status).toBe(404)
    expect(isAuthError(notFound)).toBe(false)
  })
})

describe('fetchCalendarEventsFromGoogleAPI paging limit', () => {
  test('warns instead of failing silently when there are too many pages', async () => {
    const pages = Array.from({ length: 11 }, (_, page) =>
      jsonResponse({
        items: [
          timed(
            `Event ${page}`,
            '2025-02-20T14:00:00Z',
            '2025-02-20T15:00:00Z',
          ),
        ],
        nextPageToken: `page-${page + 1}`,
      }),
    )
    const fn = mockFetch(...pages)
    const warn = spyOn(console, 'warn').mockImplementation(() => {})

    const events = await fetchCalendarEventsFromGoogleAPI(
      't',
      TIMEZONE,
      'primary',
    )

    expect(fn).toHaveBeenCalledTimes(10)
    expect(events).toHaveLength(10)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0][0])).toContain('first 10 events')
    warn.mockRestore()
  })

  test('does not warn when the last page has no token', async () => {
    mockFetch(jsonResponse({ items: [] }))
    const warn = spyOn(console, 'warn').mockImplementation(() => {})

    await fetchCalendarEventsFromGoogleAPI('t', TIMEZONE, 'primary')

    expect(warn).not.toHaveBeenCalled()
    warn.mockRestore()
  })
})
