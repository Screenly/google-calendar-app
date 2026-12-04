import { expect, test, type Page, type Request } from '@playwright/test'
import {
  createMockScreenlyForScreenshots,
  FIXED_SCREENSHOT_DATE,
  setupScreenlyJsMock,
} from '@screenly/edge-apps/test/screenshots'

// Behaviour checks against the production build, with Google mocked.
// FIXED_SCREENSHOT_DATE = Wed 19 Feb 2025, 4:20 PM in America/New_York.

const GOOGLE_EVENTS = /googleapis\.com\/calendar\/v3\/calendars\//
const OAUTH_URL = 'https://oauth.test/tokens/'

type Item = Record<string, unknown>

const timed = (summary: string, start: string, end: string): Item => ({
  id: summary,
  summary,
  start: { dateTime: start },
  end: { dateTime: end },
})

const allDay = (summary: string, start: string, end: string): Item => ({
  id: summary,
  summary,
  start: { date: start },
  end: { date: end },
})

const ITEMS: Item[] = [
  timed('Morning Session', '2025-02-19T16:00:00Z', '2025-02-19T19:00:00Z'),
  timed('Ongoing Meeting', '2025-02-19T20:00:00Z', '2025-02-19T22:00:00Z'),
  timed('Design Review', '2025-02-19T21:30:00Z', '2025-02-19T22:30:00Z'),
  timed('Client Call', '2025-02-19T23:00:00Z', '2025-02-20T00:00:00Z'),
  timed('Tomorrow Standup', '2025-02-20T14:00:00Z', '2025-02-20T15:00:00Z'),
]

interface Setup {
  settings?: Record<string, string>
  google?: (request: Request) => { status: number; body: unknown } | 'abort'
  oauthToken?: string
}

interface Harness {
  googleRequests: Request[]
  oauthRequests: Request[]
  colorRequests: Request[]
  errors: string[]
}

async function open(page: Page, setup: Setup = {}): Promise<Harness> {
  const harness: Harness = {
    googleRequests: [],
    oauthRequests: [],
    colorRequests: [],
    errors: [],
  }

  const { screenlyJsContent } = createMockScreenlyForScreenshots(
    { coordinates: [40.7128, -74.006], location: 'New York, NY' },
    {
      access_token: 'valid-token',
      calendar_id: 'primary',
      calendar_mode: 'agenda',
      display_errors: 'false',
      override_locale: 'en',
      override_timezone: 'America/New_York',
      screenly_app_auth_token: 'app-auth-token',
      screenly_oauth_tokens_url: OAUTH_URL,
      ...setup.settings,
    },
  )
  await setupScreenlyJsMock(
    page,
    `${screenlyJsContent}
    window.__readyCount = 0;
    window.screenly.signalReadyForRendering = () => { window.__readyCount++ };`,
  )

  page.on('pageerror', (error) => harness.errors.push(error.message))

  await page.route(`${OAUTH_URL}**`, async (route) => {
    harness.oauthRequests.push(route.request())
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ token: setup.oauthToken ?? 'fresh-token' }),
    })
  })

  await page.route(/googleapis\.com\/calendar\/v3\/colors/, async (route) => {
    harness.colorRequests.push(route.request())
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        event: { '4': { background: '#ff887c', foreground: '#1d1d1d' } },
      }),
    })
  })

  await page.route(GOOGLE_EVENTS, async (route) => {
    harness.googleRequests.push(route.request())
    const reply = setup.google?.(route.request()) ?? {
      status: 200,
      body: { items: ITEMS },
    }
    if (reply === 'abort') return route.abort()
    await route.fulfill({
      status: reply.status,
      contentType: 'application/json',
      body: JSON.stringify(reply.body),
    })
  })

  await page.goto('/')
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as { __readyCount: number }).__readyCount,
      ),
    )
    .toBe(1)
  return harness
}

const nextTitle = (page: Page) => page.locator('[data-next-title]')
const laterTitles = (page: Page) => page.locator('.agenda-event-title')
const status = (page: Page) => page.locator('[data-status]')

test.beforeEach(async ({ page }) => {
  await page.clock.install({ time: FIXED_SCREENSHOT_DATE })
})

test.describe('rendering', () => {
  test('shows the ongoing event big and the rest grouped by day', async ({
    page,
  }) => {
    const { errors, googleRequests } = await open(page)

    await expect(nextTitle(page)).toHaveText('Ongoing Meeting')
    await expect(page.locator('[data-next-when]')).toHaveText('now')
    await expect(page.locator('[data-next-time]')).toHaveText('3:00 – 5:00 PM')
    await expect(page.locator('[data-next]')).toHaveClass(/is-now/)
    await expect(page.locator('.agenda-day-label')).toHaveText([
      'today',
      'tomorrow',
    ])
    // Morning Session finished at 2 PM, so it is gone
    await expect(laterTitles(page)).toHaveText([
      'Design Review',
      'Client Call',
      'Tomorrow Standup',
    ])
    await expect(page.locator('[data-date]')).toHaveText(
      'Wednesday, February 19, 2025',
    )
    await expect(page.locator('[data-clock]')).toHaveText('04:20 PM')
    await expect(status(page)).toBeHidden()

    expect(googleRequests).toHaveLength(1)
    expect(googleRequests[0].headers().authorization).toBe('Bearer valid-token')
    expect(errors).toEqual([])
  })

  test('counts down to the next event when nothing is on now', async ({
    page,
  }) => {
    await open(page, {
      google: () => ({
        status: 200,
        body: {
          items: [
            timed('Later', '2025-02-19T21:45:00Z', '2025-02-19T22:00:00Z'),
          ],
        },
      }),
    })

    await expect(nextTitle(page)).toHaveText('Later')
    await expect(page.locator('[data-next-when]')).toHaveText('in 25 minutes')
    await expect(page.locator('[data-next]')).not.toHaveClass(/is-now/)
    await expect(page.locator('.agenda-later')).toBeHidden()
  })

  test('files all-day events under their own day in the screen timezone', async ({
    page,
  }) => {
    await open(page, {
      google: () => ({
        status: 200,
        body: {
          items: [
            allDay('Company Holiday', '2025-02-20', '2025-02-21'),
            ...ITEMS,
          ],
        },
      }),
    })

    const tomorrow = page.locator('.agenda-day').nth(1)
    await expect(tomorrow.locator('.agenda-day-label')).toHaveText('tomorrow')
    await expect(tomorrow.locator('.agenda-event').first()).toHaveText(
      'All dayCompany Holiday',
    )
    await expect(
      page.locator('.agenda-day').first().getByText('Company Holiday'),
    ).toHaveCount(0)
  })
})

test.describe('settings', () => {
  test('daily mode shows only today', async ({ page }) => {
    await open(page, { settings: { calendar_mode: 'agenda_daily' } })

    await expect(nextTitle(page)).toHaveText('Ongoing Meeting')
    await expect(laterTitles(page)).toHaveText(['Design Review', 'Client Call'])
  })

  test('next event only hides the list', async ({ page }) => {
    await open(page, { settings: { calendar_mode: 'agenda_next' } })

    await expect(nextTitle(page)).toHaveText('Ongoing Meeting')
    await expect(page.locator('.agenda-later')).toBeHidden()
  })

  test('shrinks long titles', async ({ page }) => {
    const title =
      'Quarterly planning review with the regional operations and finance teams'
    await open(page, {
      google: () => ({
        status: 200,
        body: {
          items: [timed(title, '2025-02-19T21:00:00Z', '2025-02-19T22:00:00Z')],
        },
      }),
    })

    await expect(nextTitle(page)).toHaveText(title)
    await expect(nextTitle(page)).toHaveClass(/is-long/)
  })

  test('uses the locale setting', async ({ page }) => {
    await open(page, { settings: { override_locale: 'fr' } })

    await expect(page.locator('[data-next-when]')).toHaveText('maintenant')
    await expect(page.locator('.agenda-day-label').first()).toHaveText(
      'aujourd’hui',
    )
  })
})

test.describe('Google API', () => {
  test('requests the configured calendar, encoded', async ({ page }) => {
    const { googleRequests } = await open(page, {
      settings: { calendar_id: 'team@group.calendar.google.com' },
    })

    const url = new URL(googleRequests[0].url())
    expect(url.pathname).toBe(
      '/calendar/v3/calendars/team%40group.calendar.google.com/events',
    )
    expect(url.searchParams.get('singleEvents')).toBe('true')
  })

  test('reads every page of results', async ({ page }) => {
    const { googleRequests } = await open(page, {
      google: (request) =>
        new URL(request.url()).searchParams.get('pageToken')
          ? {
              status: 200,
              body: {
                items: [
                  timed(
                    'From Page Two',
                    '2025-02-20T16:00:00Z',
                    '2025-02-20T17:00:00Z',
                  ),
                ],
              },
            }
          : { status: 200, body: { items: ITEMS, nextPageToken: 'p2' } },
    })

    await expect(laterTitles(page).last()).toHaveText('From Page Two')
    expect(googleRequests).toHaveLength(2)
  })

  test('says so when there is nothing coming up', async ({ page }) => {
    await open(page, { google: () => ({ status: 200, body: { items: [] } }) })

    await expect(status(page)).toHaveText('Nothing scheduled')
    await expect(status(page)).toBeVisible()
  })

  test('says the calendar is unavailable when Google fails, and still signals ready', async ({
    page,
  }) => {
    const { errors } = await open(page, {
      google: () => ({ status: 500, body: {} }),
    })

    await expect(status(page)).toHaveText('Calendar unavailable')
    expect(errors).toEqual([])
  })
})

test.describe('access token', () => {
  test('fetches a token from Screenly when none is set', async ({ page }) => {
    const { oauthRequests, googleRequests } = await open(page, {
      settings: { access_token: '' },
    })

    await expect(nextTitle(page)).toHaveText('Ongoing Meeting')
    expect(oauthRequests).toHaveLength(1)
    expect(oauthRequests[0].url()).toBe(`${OAUTH_URL}access_token/`)
    expect(oauthRequests[0].headers().authorization).toBe(
      'Bearer app-auth-token',
    )
    expect(googleRequests[0].headers().authorization).toBe('Bearer fresh-token')
  })

  test('gets a fresh token and retries when Google rejects the current one', async ({
    page,
  }) => {
    const { oauthRequests, googleRequests } = await open(page, {
      settings: { access_token: 'expired-token' },
      google: (request) =>
        request.headers().authorization === 'Bearer fresh-token'
          ? { status: 200, body: { items: ITEMS } }
          : { status: 401, body: {} },
    })

    await expect(nextTitle(page)).toHaveText('Ongoing Meeting')
    expect(oauthRequests).toHaveLength(1)
    expect(googleRequests).toHaveLength(2)
  })

  test('shows unavailable when no token can be had', async ({ page }) => {
    const { googleRequests } = await open(page, {
      settings: { access_token: '' },
      oauthToken: '',
    })

    await expect(status(page)).toHaveText('Calendar unavailable')
    expect(googleRequests).toHaveLength(0)
  })
})

test.describe('over time', () => {
  test('moves on when the current event ends', async ({ page }) => {
    await open(page)
    await expect(nextTitle(page)).toHaveText('Ongoing Meeting')

    // 5:01 PM: Ongoing Meeting is over, Design Review (4:30–5:30) is on
    await page.clock.runFor('41:00')

    await expect(nextTitle(page)).toHaveText('Design Review')
    await expect(page.locator('[data-next-when]')).toHaveText('now')
    await expect(page.locator('[data-clock]')).toHaveText('05:01 PM')
  })

  test('picks up new events within a minute', async ({ page }) => {
    let booked = false
    await open(page, {
      google: () => ({
        status: 200,
        body: {
          items: booked
            ? [
                ...ITEMS,
                timed(
                  'Room Booked',
                  '2025-02-19T23:30:00Z',
                  '2025-02-20T00:00:00Z',
                ),
              ]
            : ITEMS,
        },
      }),
    })
    await expect(laterTitles(page)).not.toContainText(['Room Booked'])

    booked = true
    await page.clock.runFor('01:01')

    await expect(laterTitles(page)).toContainText(['Room Booked'])
  })

  test('keeps showing the last events when a refresh fails', async ({
    page,
  }) => {
    let offline = false
    await open(page, {
      google: () =>
        offline ? 'abort' : { status: 200, body: { items: ITEMS } },
    })
    await expect(nextTitle(page)).toHaveText('Ongoing Meeting')

    offline = true
    await page.clock.runFor('02:01')

    await expect(nextTitle(page)).toHaveText('Ongoing Meeting')
    await expect(status(page)).toBeHidden()
  })

  test('rolls over to the next day at midnight', async ({ page }) => {
    await open(page, { settings: { calendar_mode: 'agenda_daily' } })
    await expect(laterTitles(page)).not.toContainText(['Tomorrow Standup'])

    // 7:40 hours later it is 12:00 AM Thursday in New York
    await page.clock.fastForward('07:40:30')

    await expect(page.locator('[data-date]')).toHaveText(
      'Thursday, February 20, 2025',
    )
    await expect(nextTitle(page)).toHaveText('Tomorrow Standup')
    await expect(page.locator('[data-next-when]')).toHaveText('in 9 hours')
  })
})

test.describe('display setting', () => {
  test('defaults to the agenda layout', async ({ page }) => {
    const { colorRequests } = await open(page, {
      settings: { calendar_mode: '' },
    })

    await expect(page.locator('body')).toHaveClass(/layout-agenda/)
    await expect(page.locator('.agenda')).toBeVisible()
    await expect(page.locator('#app')).toHaveCount(0)
    await expect(page.locator('auto-scaler')).toHaveCount(1)
    expect(colorRequests).toHaveLength(0)
  })

  test('falls back to agenda for an unknown value', async ({ page }) => {
    await open(page, { settings: { calendar_mode: 'something-else' } })

    await expect(page.locator('.agenda')).toBeVisible()
  })
})

test.describe('classic layout', () => {
  const PAST_THIS_WEEK = timed(
    'Monday Call',
    '2025-02-17T19:00:00Z',
    '2025-02-17T20:00:00Z',
  )

  test('shows the weekly grid with the whole week, in event colours', async ({
    page,
  }) => {
    const { googleRequests, colorRequests, errors } = await open(page, {
      settings: { calendar_mode: 'weekly' },
      google: () => ({
        status: 200,
        body: {
          items: [{ ...PAST_THIS_WEEK, colorId: '4' }, ...ITEMS],
        },
      }),
    })

    await expect(page.locator('body')).toHaveClass(/layout-classic/)
    await expect(page.locator('.agenda')).toHaveCount(0)
    await expect(page.locator('auto-scaler')).toHaveCount(1)
    await expect(page.locator('#weekly-calendar')).toHaveClass(/active/)
    await expect(page.locator('#weekly-calendar')).toBeVisible()
    await expect(page.locator('#daily-calendar')).toBeHidden()
    // Already over, but still part of this week's grid
    await expect(page.getByText('Monday Call')).toBeVisible()
    await expect(page.getByText('Ongoing Meeting')).toBeVisible()

    // Sunday 16 Feb, midnight in New York, to the next Sunday
    const url = new URL(googleRequests[0].url())
    expect(url.searchParams.get('timeMin')).toBe('2025-02-16T05:00:00.000Z')
    expect(url.searchParams.get('timeMax')).toBe('2025-02-23T05:00:00.000Z')
    expect(colorRequests.length).toBeGreaterThan(0)
    expect(errors).toEqual([])

    const colouredEvent = await page.evaluate(() => {
      const find = (root: Document | ShadowRoot): string | null => {
        for (const el of root.querySelectorAll<HTMLElement>('*')) {
          if (
            el.textContent?.trim() === 'Monday Call' ||
            el.textContent?.includes('Monday Call')
          ) {
            let node: HTMLElement | null = el
            while (node) {
              const bg = getComputedStyle(node).backgroundColor
              if (bg === 'rgb(255, 136, 124)') return bg
              node = node.parentElement
            }
          }
          if (el.shadowRoot) {
            const found = find(el.shadowRoot)
            if (found) return found
          }
        }
        return null
      }
      return find(document)
    })
    expect(colouredEvent).toBe('rgb(255, 136, 124)')
  })
})

test.describe('classic layout views', () => {
  test('shows the daily and schedule views', async ({ page }) => {
    await open(page, {
      settings: { calendar_mode: 'daily' },
    })
    await expect(page.locator('#daily-calendar')).toBeVisible()
    await expect(page.getByText('Design Review')).toBeVisible()

    await open(page, {
      settings: { calendar_mode: 'schedule' },
    })
    await expect(page.locator('#schedule-calendar')).toBeVisible()
    await expect(page.getByText('Tomorrow Standup')).toBeVisible()
  })

  test('gets a fresh token and retries when Google rejects the current one', async ({
    page,
  }) => {
    const { oauthRequests } = await open(page, {
      settings: { calendar_mode: 'schedule', access_token: 'expired-token' },
      google: (request) =>
        request.headers().authorization === 'Bearer fresh-token'
          ? { status: 200, body: { items: ITEMS } }
          : { status: 401, body: {} },
    })

    await expect(page.getByText('Ongoing Meeting')).toBeVisible()
    expect(oauthRequests).toHaveLength(1)
  })

  test('still signals ready when Google fails', async ({ page }) => {
    const { errors } = await open(page, {
      settings: { calendar_mode: 'schedule' },
      google: () => ({ status: 500, body: {} }),
    })

    await expect(page.locator('#schedule-calendar')).toBeVisible()
    expect(errors).toEqual([])
  })
})

test.describe('slow refreshes', () => {
  test('never start a refresh while the last one is still waiting', async ({
    page,
  }) => {
    await open(page)
    await expect(nextTitle(page)).toHaveText('Ongoing Meeting')

    let started = 0
    let release: () => void = () => {}
    const held = new Promise<void>((resolve) => (release = resolve))
    await page.route(GOOGLE_EVENTS, async (route) => {
      started++
      await held
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: ITEMS }),
      })
    })

    // Google hangs for four refresh intervals
    await page.clock.runFor('04:30')
    expect(started).toBe(1)

    release()
    await expect(nextTitle(page)).toHaveText('Ongoing Meeting')
    await page.clock.runFor('01:00')
    await expect.poll(() => started).toBe(2)
  })
})
