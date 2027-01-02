/**
 * The one rule over a schedule spec, as the SDK applies it when a schedule
 * is built (spec `issues/2026-12-15-scheduled-event-triggers`, part 1). The
 * API keeps a copy of this module and a parity test in `packages/api` holds
 * the two to the same answers.
 */
import { describe, expect, it } from 'vitest';

import {
  SCHEDULE_INTERVAL_MAX_EVERY,
  validateScheduleSpec,
  wallTimeInZone,
} from '../schedule-spec';
import type { ScheduleSpecValidation } from '../schedule-spec';

/** The field a refusal names; a validation that passed is a failed test. */
function fieldOf(result: ScheduleSpecValidation): string {
  if (result.ok) {
    throw new Error('expected the schedule to be refused');
  }
  return result.field;
}

describe('validateScheduleSpec', () => {
  it('reads an interval schedule: an integer every of a known unit, with no time zone', () => {
    expect(validateScheduleSpec({ type: 'interval', every: 15, unit: 'minutes' })).toEqual({
      ok: true,
      spec: { type: 'interval', every: 15, unit: 'minutes' },
    });
    for (const unit of ['minutes', 'hours', 'days']) {
      expect(validateScheduleSpec({ type: 'interval', every: 1, unit }).ok).toBe(true);
    }
    expect(validateScheduleSpec({ type: 'interval', every: SCHEDULE_INTERVAL_MAX_EVERY, unit: 'minutes' }).ok).toBe(true);
  });

  it('refuses an every outside 1 to 525600, a fractional one, and an unknown unit', () => {
    for (const every of [0, -1, 525601, 1.5, '15', undefined]) {
      const result = validateScheduleSpec({ type: 'interval', every, unit: 'minutes' });
      expect(result).toMatchObject({ ok: false, field: 'schedule.every' });
    }
    const unit = validateScheduleSpec({ type: 'interval', every: 15, unit: 'fortnights' });
    expect(unit).toEqual({
      ok: false,
      field: 'schedule.unit',
      message: 'is "fortnights"; a unit is minutes, hours, days',
    });
  });

  it('reads a daily schedule and refuses a time that is not a 24-hour HH:MM', () => {
    expect(validateScheduleSpec({ type: 'daily', at: '08:00', timeZone: 'Europe/Rome' })).toEqual({
      ok: true,
      spec: { type: 'daily', at: '08:00', timeZone: 'Europe/Rome' },
    });
    for (const at of ['8:00', '24:00', '08:60', '08:00:00', '0800', undefined]) {
      expect(validateScheduleSpec({ type: 'daily', at, timeZone: 'UTC' })).toMatchObject({
        ok: false,
        field: 'schedule.at',
      });
    }
  });

  it('refuses a time zone Intl.DateTimeFormat does not accept, naming a usable one', () => {
    expect(validateScheduleSpec({ type: 'daily', at: '08:00', timeZone: 'Mars/Olympus' })).toEqual({
      ok: false,
      field: 'schedule.timeZone',
      message:
        'is "Mars/Olympus", which is not a time zone Intl.DateTimeFormat accepts; use a name such as "Europe/Rome" or "UTC"',
    });
    expect(fieldOf(validateScheduleSpec({ type: 'daily', at: '08:00', timeZone: '' }))).toBe('schedule.timeZone');
    expect(fieldOf(validateScheduleSpec({ type: 'daily', at: '08:00' }))).toBe('schedule.timeZone');
    for (const timeZone of ['UTC', 'America/Argentina/Buenos_Aires', 'Asia/Kolkata', 'Europe/Rome']) {
      expect(validateScheduleSpec({ type: 'daily', at: '08:00', timeZone }).ok).toBe(true);
    }
  });

  it('reads a weekly schedule with its weekdays sorted from Monday', () => {
    expect(validateScheduleSpec({ type: 'weekly', on: ['friday', 'monday'], at: '09:00', timeZone: 'UTC' })).toEqual({
      ok: true,
      spec: { type: 'weekly', on: ['monday', 'friday'], at: '09:00', timeZone: 'UTC' },
    });
  });

  it('refuses a weekly schedule with no weekday, an unknown one, a repeated one, or one that is not lowercase', () => {
    expect(validateScheduleSpec({ type: 'weekly', on: [], at: '09:00', timeZone: 'UTC' })).toMatchObject({
      ok: false,
      field: 'schedule.on',
    });
    expect(fieldOf(validateScheduleSpec({ type: 'weekly', on: 'monday', at: '09:00', timeZone: 'UTC' }))).toBe('schedule.on');
    expect(fieldOf(validateScheduleSpec({ type: 'weekly', on: ['Monday'], at: '09:00', timeZone: 'UTC' }))).toBe('schedule.on');
    expect(validateScheduleSpec({ type: 'weekly', on: ['monday', 'monday'], at: '09:00', timeZone: 'UTC' })).toEqual({
      ok: false,
      field: 'schedule.on',
      message: 'names "monday" more than once; a weekday appears once',
    });
  });

  it('reads a monthly schedule by day of the month or by the last day', () => {
    expect(validateScheduleSpec({ type: 'monthly', onDay: 1, at: '00:00', timeZone: 'Europe/Rome' })).toEqual({
      ok: true,
      spec: { type: 'monthly', onDay: 1, at: '00:00', timeZone: 'Europe/Rome' },
    });
    expect(validateScheduleSpec({ type: 'monthly', lastDay: true, at: '23:59', timeZone: 'UTC' })).toEqual({
      ok: true,
      spec: { type: 'monthly', lastDay: true, at: '23:59', timeZone: 'UTC' },
    });
  });

  it('refuses a monthly schedule with both a day and the last day, neither, a day outside 1 to 31, or a last day that is not true', () => {
    expect(fieldOf(validateScheduleSpec({ type: 'monthly', onDay: 1, lastDay: true, at: '00:00', timeZone: 'UTC' }))).toBe('schedule.onDay');
    expect(fieldOf(validateScheduleSpec({ type: 'monthly', at: '00:00', timeZone: 'UTC' }))).toBe('schedule.onDay');
    for (const onDay of [0, 32, 1.5, '1']) {
      expect(fieldOf(validateScheduleSpec({ type: 'monthly', onDay, at: '00:00', timeZone: 'UTC' }))).toBe('schedule.onDay');
    }
    expect(fieldOf(validateScheduleSpec({ type: 'monthly', lastDay: 'yes', at: '00:00', timeZone: 'UTC' }))).toBe('schedule.lastDay');
  });

  it('reads a once schedule whose instant is its local wall time in its zone', () => {
    expect(
      validateScheduleSpec({ type: 'once', local: '2026-12-31T23:00:00', instant: '2026-12-31T22:00:00Z', timeZone: 'Europe/Rome' }),
    ).toEqual({
      ok: true,
      spec: { type: 'once', local: '2026-12-31T23:00:00', instant: '2026-12-31T22:00:00Z', timeZone: 'Europe/Rome' },
    });
    // A summer wall time in Rome is two hours ahead of UTC.
    expect(validateScheduleSpec({ type: 'once', local: '2026-07-01T08:00:00', instant: '2026-07-01T06:00:00Z', timeZone: 'Europe/Rome' }).ok).toBe(true);
    // A past instant is read like any other: the SDK refuses it at push, the reconciler records it as completed.
    expect(validateScheduleSpec({ type: 'once', local: '2020-01-01T00:00:00', instant: '2020-01-01T00:00:00Z', timeZone: 'UTC' }).ok).toBe(true);
  });

  it('refuses a once schedule whose instant is not its wall time, whose shapes are wrong, or whose date does not exist', () => {
    expect(
      validateScheduleSpec({ type: 'once', local: '2026-12-31T23:00:00', instant: '2026-12-31T23:00:00Z', timeZone: 'Europe/Rome' }),
    ).toEqual({
      ok: false,
      field: 'schedule.instant',
      message:
        'is "2026-12-31T23:00:00Z", which is the wall time 2027-01-01T00:00:00 in Europe/Rome and not the local wall time "2026-12-31T23:00:00"',
    });
    expect(fieldOf(validateScheduleSpec({ type: 'once', local: '2026-12-31T23:00', instant: '2026-12-31T22:00:00Z', timeZone: 'Europe/Rome' }))).toBe('schedule.local');
    expect(fieldOf(validateScheduleSpec({ type: 'once', local: '2026-12-31T23:00:00', instant: '2026-12-31T22:00:00', timeZone: 'Europe/Rome' }))).toBe('schedule.instant');
    expect(fieldOf(validateScheduleSpec({ type: 'once', local: '2026-02-29T10:00:00', instant: '2026-02-29T10:00:00Z', timeZone: 'UTC' }))).toBe('schedule.local');
    expect(validateScheduleSpec({ type: 'once', local: '2024-02-29T10:00:00', instant: '2024-02-29T10:00:00Z', timeZone: 'UTC' }).ok).toBe(true);
    expect(fieldOf(validateScheduleSpec({ type: 'once', local: '2026-04-31T10:00:00', instant: '2026-04-31T10:00:00Z', timeZone: 'UTC' }))).toBe('schedule.local');
    expect(fieldOf(validateScheduleSpec({ type: 'once', local: '2026-12-31T24:00:00', instant: '2026-12-31T24:00:00Z', timeZone: 'UTC' }))).toBe('schedule.local');
  });

  it('reads a six-field cron expression with exactly one ? among its two day fields', () => {
    expect(validateScheduleSpec({ type: 'cron', expression: '0 9 ? * MON-FRI *', timeZone: 'Europe/Rome' })).toEqual({
      ok: true,
      spec: { type: 'cron', expression: '0 9 ? * MON-FRI *', timeZone: 'Europe/Rome' },
    });
    expect(validateScheduleSpec({ type: 'cron', expression: '59 23 L * ? *', timeZone: 'UTC' }).ok).toBe(true);
    expect(validateScheduleSpec({ type: 'cron', expression: '0 9 1W * ?', timeZone: 'UTC' }).ok).toBe(false);
    expect(validateScheduleSpec({ type: 'cron', expression: '0 9 1W * ? 2027', timeZone: 'UTC' })).toMatchObject({ ok: true });
    expect(validateScheduleSpec({ type: 'cron', expression: '0 9 ? * MON#3 2027', timeZone: 'UTC' })).toMatchObject({ ok: true });
  });

  it('refuses a cron expression with another field count, a stray character, or the wrong number of ?', () => {
    expect(validateScheduleSpec({ type: 'cron', expression: '9 ? * MON-FRI *', timeZone: 'UTC' })).toMatchObject({
      ok: false,
      field: 'schedule.expression',
      message: 'has 5 fields; a schedule expression has six: minutes, hours, day of month, month, day of week and year',
    });
    expect(fieldOf(validateScheduleSpec({ type: 'cron', expression: '0 9 ? * MON FRI *', timeZone: 'UTC' }))).toBe('schedule.expression');
    expect(validateScheduleSpec({ type: 'cron', expression: '0 9 ? * MON-FRI; *', timeZone: 'UTC' })).toMatchObject({
      ok: false,
      field: 'schedule.expression',
    });
    expect(validateScheduleSpec({ type: 'cron', expression: '0 9 ? * ? *', timeZone: 'UTC' })).toMatchObject({
      ok: false,
      field: 'schedule.expression',
      message: 'has 2 "?" among its day-of-month and day-of-week fields; exactly one of the two must carry it',
    });
    expect(fieldOf(validateScheduleSpec({ type: 'cron', expression: '0 9 * * MON-FRI *', timeZone: 'UTC' }))).toBe('schedule.expression');
  });

  it('refuses a cron number outside of its field, naming the number and the field', () => {
    const refusals: readonly (readonly [string, string])[] = [
      ['60 0 * * ? *', 'has 60 in its minutes field, which takes 0 to 59'],
      ['0 24 * * ? *', 'has 24 in its hours field, which takes 0 to 23'],
      ['0 0 0 * ? *', 'has 0 in its day-of-month field, which takes 1 to 31'],
      ['0 0 32W * ? *', 'has 32 in its day-of-month field, which takes 1 to 31'],
      ['0 0 1 13 ? *', 'has 13 in its month field, which takes 1 to 12'],
      ['0 0 ? * 0 *', 'has 0 in its day-of-week field, which takes 1 to 7'],
      ['0 0 ? * 8#1 *', 'has 8 in its day-of-week field, which takes 1 to 7'],
      ['0 0 1 1 ? 2200', 'has 2200 in its year field, which takes 1970 to 2199'],
      ['0,75 0 * * ? *', 'has 75 in its minutes field, which takes 0 to 59'],
      ['0 9-24/2 * * ? *', 'has 24 in its hours field, which takes 0 to 23'],
    ];
    for (const [expression, message] of refusals) {
      expect(validateScheduleSpec({ type: 'cron', expression, timeZone: 'UTC' })).toEqual({ ok: false, field: 'schedule.expression', message });
    }
  });

  it('accepts both ends of every cron field, and leaves a step, a week and a name to Scheduler', () => {
    for (const expression of ['0 0 1 1 ? 1970', '59 23 31 12 ? 2199', '0 0 ? * 1,7 *', '00 09 ? * 6L *', '0/90 0/48 1/40 1/24 ? 2027/300', '0 0 ? * MON#9 *', '0 0 LW JAN-DEC ? *']) {
      expect(validateScheduleSpec({ type: 'cron', expression, timeZone: 'UTC' })).toMatchObject({ ok: true });
    }
  });

  it('refuses a spec that is not an object, has no known type, or carries a member its type does not accept', () => {
    expect(validateScheduleSpec(undefined)).toEqual({ ok: false, field: 'schedule', message: 'is nothing; it must be an object' });
    expect(fieldOf(validateScheduleSpec([]))).toBe('schedule');
    expect(validateScheduleSpec({ type: 'hourly', at: '08:00' })).toMatchObject({ ok: false, field: 'schedule.type' });
    expect(validateScheduleSpec({ at: '08:00' })).toMatchObject({ ok: false, field: 'schedule.type' });
    // A calendar schedule does not compile without its time zone, and a manifest one does not validate either.
    expect(validateScheduleSpec({ type: 'daily', at: '08:00', timezone: 'UTC' })).toEqual({
      ok: false,
      field: 'schedule.timezone',
      message: 'is not a member of a "daily" schedule',
    });
    expect(fieldOf(validateScheduleSpec({ type: 'interval', every: 15, unit: 'minutes', timeZone: 'UTC' }))).toBe('schedule.timeZone');
    expect(fieldOf(validateScheduleSpec({ type: 'cron', expression: '0 9 ? * MON-FRI *', timeZone: 'UTC', onDay: 3 }))).toBe('schedule.onDay');
  });
});

describe('wallTimeInZone', () => {
  it('answers the wall-clock time of an instant in a zone, across daylight-saving time', () => {
    expect(wallTimeInZone('2026-12-31T22:00:00Z', 'Europe/Rome')).toBe('2026-12-31T23:00:00');
    expect(wallTimeInZone('2026-07-01T06:00:00Z', 'Europe/Rome')).toBe('2026-07-01T08:00:00');
    expect(wallTimeInZone('2026-01-01T00:00:00Z', 'Asia/Kolkata')).toBe('2026-01-01T05:30:00');
    // The hour before an instant that a spring-forward skips reads midnight, never 24.
    expect(wallTimeInZone('2026-03-29T00:30:00Z', 'Europe/Rome')).toBe('2026-03-29T01:30:00');
  });
});
