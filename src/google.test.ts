import { describe, expect, test } from 'bun:test'
import { toCalendarEvent, zonedMidnight } from './google'

describe('zonedMidnight', () => {
  test('is midnight in a timezone west of UTC', () => {
    expect(zonedMidnight('2025-02-20', 'America/New_York').toISOString()).toBe(
      '2025-02-20T05:00:00.000Z',
    )
  })

  test('is midnight in a timezone east of UTC', () => {
    expect(zonedMidnight('2025-02-20', 'Asia/Tokyo').toISOString()).toBe(
      '2025-02-19T15:00:00.000Z',
    )
  })

  test('follows daylight saving time', () => {
    expect(zonedMidnight('2025-07-01', 'Europe/London').toISOString()).toBe(
      '2025-06-30T23:00:00.000Z',
    )
  })
})

describe('zonedMidnight across clock changes at midnight', () => {
  test('uses the offset in force at local midnight, not at UTC midnight', () => {
    // Santiago falls back at 00:00 on 5 Apr 2026; midnight that day is -04:00
    expect(zonedMidnight('2026-04-05', 'America/Santiago').toISOString()).toBe(
      '2026-04-05T04:00:00.000Z',
    )
  })

  test('starts the day at the jump when midnight is skipped', () => {
    // Santiago jumps from 00:00 to 01:00 on 6 Sep 2026
    expect(zonedMidnight('2026-09-06', 'America/Santiago').toISOString()).toBe(
      '2026-09-06T04:00:00.000Z',
    )
  })

  test('is still midnight on the days either side', () => {
    expect(zonedMidnight('2026-04-04', 'America/Santiago').toISOString()).toBe(
      '2026-04-04T03:00:00.000Z',
    )
    expect(zonedMidnight('2026-09-07', 'America/Santiago').toISOString()).toBe(
      '2026-09-07T03:00:00.000Z',
    )
  })

  test('is right for whole and half-hour zones far from UTC', () => {
    expect(zonedMidnight('2026-03-29', 'Asia/Kolkata').toISOString()).toBe(
      '2026-03-28T18:30:00.000Z',
    )
    expect(
      zonedMidnight('2026-04-05', 'Pacific/Kiritimati').toISOString(),
    ).toBe('2026-04-04T10:00:00.000Z')
    expect(zonedMidnight('2026-04-05', 'Pacific/Pago_Pago').toISOString()).toBe(
      '2026-04-05T11:00:00.000Z',
    )
  })
})

describe('toCalendarEvent', () => {
  test('maps a timed event', () => {
    expect(
      toCalendarEvent(
        {
          id: 'a',
          summary: 'Standup',
          start: { dateTime: '2025-02-20T09:00:00-05:00' },
          end: { dateTime: '2025-02-20T09:15:00-05:00' },
        },
        'America/New_York',
      ),
    ).toEqual({
      id: 'a',
      title: 'Standup',
      startTime: '2025-02-20T14:00:00.000Z',
      endTime: '2025-02-20T14:15:00.000Z',
      isAllDay: false,
    })
  })

  test('maps an all-day event to local midnights and names untitled ones', () => {
    expect(
      toCalendarEvent(
        { start: { date: '2025-02-20' }, end: { date: '2025-02-21' } },
        'America/New_York',
      ),
    ).toEqual({
      id: undefined,
      title: 'Busy',
      startTime: '2025-02-20T05:00:00.000Z',
      endTime: '2025-02-21T05:00:00.000Z',
      isAllDay: true,
    })
  })
})
