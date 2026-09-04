import { describe, expect, it } from 'vitest'
import { addDays, addMinutesHM, fmtDuration, gridStarts, intervalToSeconds, isoDow, localToDate, serviceDate, tzOffsetMinutes } from '../time'

describe('time helpers (Asia/Kolkata)', () => {
  it('formats durations mm:ss and h:mm:ss', () => {
    expect(fmtDuration(510)).toBe('08:30')
    expect(fmtDuration(3115)).toBe('51:55')
    expect(fmtDuration(3735)).toBe('1:02:15')
    expect(fmtDuration(-5)).toBe('00:00')
  })
  it('parses Postgres intervals', () => {
    expect(intervalToSeconds('00:09:30')).toBe(570)
    expect(intervalToSeconds('00:00:55.5')).toBe(55.5)
    expect(intervalToSeconds('1 day 02:00:00')).toBe(93600)
    expect(intervalToSeconds(null)).toBeNull()
  })
  it('IST is +330 with no DST', () => {
    expect(tzOffsetMinutes(new Date('2026-01-15T12:00:00Z'))).toBe(330)
    expect(tzOffsetMinutes(new Date('2026-07-15T12:00:00Z'))).toBe(330)
  })
  it('local wall clock → instant: 20:00 IST = 14:30 UTC', () => {
    expect(localToDate('2026-09-02', '20:00').toISOString()).toBe('2026-09-02T14:30:00.000Z')
    expect(localToDate('2026-09-02', '09:00:00').toISOString()).toBe('2026-09-02T03:30:00.000Z')
  })
  it('service date rolls at IST midnight, not UTC', () => {
    expect(serviceDate(new Date('2026-09-02T18:29:00Z'))).toBe('2026-09-02') // 23:59 IST
    expect(serviceDate(new Date('2026-09-02T18:31:00Z'))).toBe('2026-09-03') // 00:01 IST
  })
  it('grid 09:00–20:00 in 60-minute cells has 11 rows', () => {
    const g = gridStarts('09:00', '20:00', 60)
    expect(g).toHaveLength(11); expect(g[0]).toBe('09:00'); expect(g[10]).toBe('19:00')
    expect(addMinutesHM('19:00', 60)).toBe('20:00')
  })
  it('day arithmetic and ISO weekday (Mon = 1)', () => {
    expect(addDays('2026-09-02', 3)).toBe('2026-09-05')
    expect(addDays('2026-08-30', 3)).toBe('2026-09-02')
    expect(isoDow('2026-09-02')).toBe(3) // Wednesday
    expect(isoDow('2026-09-07')).toBe(1) // Monday — closed
    expect(isoDow('2026-09-06')).toBe(7) // Sunday — weekend demo times
  })
})
