import { describe, expect, it } from 'vitest';
import { describeSchedule, parseSchedule } from '../src/schedule.ts';

// Month is 0-based. 2026-12-20 is a Sunday.
const at = (y: number, mo: number, d: number, h = 0, mi = 0, s = 0, ms = 0) => new Date(y, mo, d, h, mi, s, ms);
const next = (spec: string, from: Date) => parseSchedule(spec)!.next(from);

describe('parseSchedule', () => {
  it('daily: later today, or tomorrow when the time has passed', () => {
    expect(next('daily 02:00', at(2026, 11, 20, 1, 30))).toEqual(at(2026, 11, 20, 2, 0));
    expect(next('daily 02:00', at(2026, 11, 20, 23, 59))).toEqual(at(2026, 11, 21, 2, 0));
    expect(next('daily 9:05', at(2026, 11, 20, 9, 4, 59))).toEqual(at(2026, 11, 20, 9, 5));
  });

  it('is strictly after from', () => {
    expect(next('daily 02:00', at(2026, 11, 20, 2, 0))).toEqual(at(2026, 11, 21, 2, 0));
    expect(next('daily 02:00', at(2026, 11, 20, 1, 59, 59, 999))).toEqual(at(2026, 11, 20, 2, 0));
    expect(next('weekly sun 08:00', at(2026, 11, 20, 8, 0))).toEqual(at(2026, 11, 27, 8, 0));
    expect(next('hourly', at(2026, 11, 20, 5, 0))).toEqual(at(2026, 11, 20, 6, 0));
  });

  it('daily crosses month and year ends', () => {
    expect(next('daily 00:00', at(2026, 11, 31, 12, 0))).toEqual(at(2027, 0, 1, 0, 0));
    expect(next('daily 06:30', at(2027, 1, 28, 7, 0))).toEqual(at(2027, 2, 1, 6, 30));
    expect(next('daily 06:30', at(2028, 1, 28, 7, 0))).toEqual(at(2028, 1, 29, 6, 30));
  });

  it('weekly: every day name, same day later, and the wrap to next week', () => {
    const sunday = at(2026, 11, 20, 12, 0);
    const names = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
    names.forEach((name, i) => {
      const n = next(`weekly ${name} 08:00`, sunday);
      expect(n.getDay()).toBe(i);
      // Sunday 08:00 already passed, so it lands a full week on.
      expect(n).toEqual(at(2026, 11, 20 + (i === 0 ? 7 : i), 8, 0));
    });
    expect(next('weekly sun 18:00', sunday)).toEqual(at(2026, 11, 20, 18, 0));
    // Saturday to Monday wraps the week.
    expect(next('weekly mon 08:00', at(2026, 11, 26, 9, 0))).toEqual(at(2026, 11, 28, 8, 0));
    // Wraps over the year end: Thu 2026-12-31 to Fri 2027-01-01.
    expect(next('weekly fri 00:15', at(2026, 11, 31, 23, 0))).toEqual(at(2027, 0, 1, 0, 15));
  });

  it('hourly fires on the hour, across midnight', () => {
    expect(next('hourly', at(2026, 11, 20, 5, 17, 3, 9))).toEqual(at(2026, 11, 20, 6, 0));
    expect(next('hourly', at(2026, 11, 31, 23, 30))).toEqual(at(2027, 0, 1, 0, 0));
  });

  it('every N minutes or hours counts from the from date', () => {
    expect(next('every 15m', at(2026, 11, 20, 5, 17, 3))).toEqual(at(2026, 11, 20, 5, 32, 3));
    expect(next('every 2h', at(2026, 11, 20, 23, 10))).toEqual(at(2026, 11, 21, 1, 10));
    expect(next('every 1m', at(2026, 11, 31, 23, 59, 30))).toEqual(at(2027, 0, 1, 0, 0, 30));
  });

  it('ignores case and extra spaces', () => {
    const from = at(2026, 11, 20, 12, 0);
    expect(next('  DAILY   02:00 ', from)).toEqual(next('daily 02:00', from));
    expect(next('Weekly  MON\t08:00', from)).toEqual(at(2026, 11, 21, 8, 0));
    expect(next(' Hourly ', from)).toEqual(at(2026, 11, 20, 13, 0));
    expect(next('EVERY  30M', from)).toEqual(at(2026, 11, 20, 12, 30));
  });

  it('returns null for anything else', () => {
    const bad = [
      '', '   ', 'daily', 'daily 24:00', 'daily 12:60', 'daily 2', 'daily 02:00 extra', 'daily 02:0', 'daily -1:00', 'daily 0200',
      'weekly 08:00', 'weekly monday 08:00', 'weekly mon', 'weekly mon 25:00', 'weekly xyz 08:00',
      'hourly 5', 'every', 'every 0m', 'every -5m', 'every 1.5h', 'every 5', 'every 5d', 'every m', 'every 5 m', 'every 99999999999999999999m',
      'monthly 1 08:00', '0 2 * * *', 'task.approved',
    ];
    for (const spec of bad) expect(parseSchedule(spec), JSON.stringify(spec)).toBeNull();
  });
});

describe('describeSchedule', () => {
  it('uses plain words', () => {
    expect(describeSchedule('weekly mon 08:00')).toBe('Every Monday at 08:00');
    expect(describeSchedule('WEEKLY sun 9:05')).toBe('Every Sunday at 09:05');
    expect(describeSchedule('daily 02:00')).toBe('Every day at 02:00');
    expect(describeSchedule('hourly')).toBe('Every hour');
    expect(describeSchedule('every 15m')).toBe('Every 15 minutes');
    expect(describeSchedule('every 1m')).toBe('Every minute');
    expect(describeSchedule('every 1h')).toBe('Every hour');
    expect(describeSchedule('every 6h')).toBe('Every 6 hours');
    expect(describeSchedule('whenever')).toBe('Not a valid schedule');
  });
});
