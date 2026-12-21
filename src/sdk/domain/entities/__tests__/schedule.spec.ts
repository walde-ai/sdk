import { describe, expect, it } from 'vitest';

import { WaldeValidationError } from '@/sdk/domain/errors';
import { SCHEDULE_BRAND } from '../task-trigger';
import { WaldeSchedule, describeSchedule } from '../schedule';

/**
 * `WaldeSchedule` writes a schedule as a sentence (spec
 * `issues/2026-12-15-scheduled-event-triggers`, part 2). Every factory
 * validates its argument when it runs, the last call of a chain runs the
 * platform's rule over the assembled spec, and the value is frozen and
 * branded.
 */
describe('WaldeSchedule: the complete surface and its text', () => {
  it('answers the text of the table for each declaration', () => {
    expect(WaldeSchedule.every(15).minutes().describe()).toBe('every 15 minutes');
    expect(WaldeSchedule.every(2).hours().describe()).toBe('every 2 hours');
    expect(WaldeSchedule.every(1).days().describe()).toBe('every 1 day');
    expect(WaldeSchedule.daily().at('08:00').inTimeZone('Europe/Rome').describe()).toBe('every day at 08:00 Europe/Rome');
    expect(WaldeSchedule.weekly().on('friday', 'monday').at('09:00').inTimeZone('Europe/Rome').describe()).toBe('every monday, friday at 09:00 Europe/Rome');
    expect(WaldeSchedule.monthly().onDay(1).at('00:00').inTimeZone('Europe/Rome').describe()).toBe('every month on day 1 at 00:00 Europe/Rome');
    expect(WaldeSchedule.monthly().onLastDay().at('23:59').inTimeZone('UTC').describe()).toBe('every month on the last day at 23:59 UTC');
    expect(WaldeSchedule.once('2026-12-31T23:00:00').inTimeZone('Europe/Rome').describe()).toBe('once at 2026-12-31T23:00:00 Europe/Rome');
    expect(WaldeSchedule.cron('0 9 ? * MON-FRI *').inTimeZone('Europe/Rome').describe()).toBe('cron(0 9 ? * MON-FRI *) Europe/Rome');
  });

  it('builds the spec of the manifest table for each declaration', () => {
    expect(WaldeSchedule.every(15).minutes().spec).toEqual({ type: 'interval', every: 15, unit: 'minutes' });
    expect(WaldeSchedule.every(1).days().spec).toEqual({ type: 'interval', every: 1, unit: 'days' });
    expect(WaldeSchedule.daily().at('08:00').inTimeZone('Europe/Rome').spec).toEqual({ type: 'daily', at: '08:00', timeZone: 'Europe/Rome' });
    expect(WaldeSchedule.weekly().on('friday', 'monday').at('09:00').inTimeZone('Europe/Rome').spec).toEqual({ type: 'weekly', on: ['monday', 'friday'], at: '09:00', timeZone: 'Europe/Rome' });
    expect(WaldeSchedule.monthly().onDay(1).at('00:00').inTimeZone('Europe/Rome').spec).toEqual({ type: 'monthly', onDay: 1, at: '00:00', timeZone: 'Europe/Rome' });
    expect(WaldeSchedule.monthly().onLastDay().at('23:59').inTimeZone('UTC').spec).toEqual({ type: 'monthly', lastDay: true, at: '23:59', timeZone: 'UTC' });
    expect(WaldeSchedule.once('2026-12-31T23:00:00').inTimeZone('Europe/Rome').spec).toEqual({ type: 'once', local: '2026-12-31T23:00:00', instant: '2026-12-31T22:00:00Z', timeZone: 'Europe/Rome' });
    expect(WaldeSchedule.cron('0 9 ? * MON-FRI *').inTimeZone('Europe/Rome').spec).toEqual({ type: 'cron', expression: '0 9 ? * MON-FRI *', timeZone: 'Europe/Rome' });
  });

  it('is a frozen value carrying the schedule brand, and its spec is frozen too', () => {
    const schedule = WaldeSchedule.daily().at('08:00').inTimeZone('Europe/Rome');

    expect(Object.isFrozen(schedule)).toBe(true);
    expect(Object.isFrozen(schedule.spec)).toBe(true);
    expect((schedule as Record<PropertyKey, unknown>)[SCHEDULE_BRAND]).toBe(true);
    expect('input' in schedule).toBe(false);
  });

  it('sorts the weekdays of a weekly schedule from Monday, whatever the order they were written in', () => {
    expect(WaldeSchedule.weekly().on('sunday', 'wednesday', 'monday').at('09:00').inTimeZone('UTC').spec).toEqual({ type: 'weekly', on: ['monday', 'wednesday', 'sunday'], at: '09:00', timeZone: 'UTC' });
  });

  it('resolves a once schedule to one instant read in its zone', () => {
    expect(WaldeSchedule.once('2026-12-31T23:00:00').inTimeZone('Europe/Rome').spec).toMatchObject({ instant: '2026-12-31T22:00:00Z' });
    expect(WaldeSchedule.once('2026-12-31T23:00:00').inTimeZone('UTC').spec).toMatchObject({ instant: '2026-12-31T23:00:00Z' });
  });
});

describe('WaldeSchedule: withInput', () => {
  it('keeps the static input on the value, beside the same spec', () => {
    const schedule = WaldeSchedule.every(15).minutes().withInput({ region: 'eu', maxBatch: '100' });

    expect(schedule.input).toEqual({ region: 'eu', maxBatch: '100' });
    expect(schedule.spec).toEqual({ type: 'interval', every: 15, unit: 'minutes' });
    expect(Object.isFrozen(schedule)).toBe(true);
  });

  it('refuses a static input that is not a plain object, naming what it received', () => {
    for (const input of ['eu', 15, null, undefined, ['eu']]) {
      expect(() => WaldeSchedule.every(15).minutes().withInput(input as never), String(input)).toThrow(WaldeValidationError);
    }
    expect(() => WaldeSchedule.every(15).minutes().withInput('eu' as never)).toThrow(/WaldeSchedule\.withInput\(\): a static input must be a plain object; received "eu"/);
    expect(() => WaldeSchedule.every(15).minutes().withInput(['eu'] as never)).toThrow(/received an array/);
  });
});

describe('WaldeSchedule: every factory refuses a bad argument when it runs, naming the value', () => {
  it('every: 1 to 525600', () => {
    for (const every of [0, -1, 525601, 1.5, Number.NaN, '15' as unknown as number]) {
      expect(() => WaldeSchedule.every(every), String(every)).toThrow(WaldeValidationError);
    }
    expect(() => WaldeSchedule.every(0)).toThrow(/WaldeSchedule\.every\(0\): "schedule\.every" is number 0; it must be an integer from 1 to 525600\./);
    expect(WaldeSchedule.every(525600).minutes().spec).toMatchObject({ every: 525600 });
  });

  it('at: a 24-hour HH:MM', () => {
    for (const at of ['8:00', '24:00', '12:60', '08:00:00', 'ab:cd', 8 as unknown as string]) {
      expect(() => WaldeSchedule.daily().at(at), String(at)).toThrow(WaldeValidationError);
    }
    expect(() => WaldeSchedule.daily().at('8:00')).toThrow(/WaldeSchedule\.daily\(\)\.at\("8:00"\): "schedule\.at" is "8:00"; it must be a 24-hour time of the form HH:MM\./);
    expect(WaldeSchedule.daily().at('00:00').inTimeZone('UTC').spec).toMatchObject({ at: '00:00' });
    expect(WaldeSchedule.daily().at('23:59').inTimeZone('UTC').spec).toMatchObject({ at: '23:59' });
  });

  it('on: one to seven distinct weekdays', () => {
    expect(() => WaldeSchedule.weekly().on()).toThrow(/WaldeSchedule\.weekly\(\)\.on\(\): "schedule\.on" has 0 entries; it must hold one to seven weekdays\./);
    expect(() => WaldeSchedule.weekly().on('monday', 'monday' as never)).toThrow(/"schedule\.on" names "monday" more than once; a weekday appears once\./);
    expect(() => WaldeSchedule.weekly().on('Monday' as never)).toThrow(/"schedule\.on" contains "Monday"; a weekday is one of monday, tuesday, wednesday, thursday, friday, saturday, sunday\./);
    expect(WaldeSchedule.weekly().on('monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday').at('00:00').inTimeZone('UTC').spec).toMatchObject({ on: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'] });
  });

  it('onDay: 1 to 31', () => {
    for (const day of [0, 32, 1.5, '1' as unknown as number]) {
      expect(() => WaldeSchedule.monthly().onDay(day), String(day)).toThrow(WaldeValidationError);
    }
    expect(() => WaldeSchedule.monthly().onDay(0)).toThrow(/WaldeSchedule\.monthly\(\)\.onDay\(0\): "schedule\.onDay" is number 0; it must be an integer from 1 to 31, or set "schedule\.lastDay" to true\./);
    expect(WaldeSchedule.monthly().onDay(31).at('00:00').inTimeZone('UTC').spec).toMatchObject({ onDay: 31 });
  });

  it('once: a local wall time of the form yyyy-mm-ddThh:mm:ss', () => {
    for (const local of ['2026-12-31', '2026-12-31T23:00', '2026-12-31 23:00:00', '2026-02-30T10:00:00', '2026-12-31T24:00:00', 2026 as unknown as string]) {
      expect(() => WaldeSchedule.once(local), String(local)).toThrow(WaldeValidationError);
    }
    expect(() => WaldeSchedule.once('2026-12-31T23:00')).toThrow(/WaldeSchedule\.once\("2026-12-31T23:00"\): "schedule\.local" is "2026-12-31T23:00", which is not a wall time of the form yyyy-mm-ddThh:mm:ss\./);
  });

  it('once: refuses a wall time its zone skips or shows twice, naming the wall time and the zone', () => {
    expect(() => WaldeSchedule.once('2026-03-29T02:30:00').inTimeZone('Europe/Rome')).toThrow(
      /WaldeSchedule\.once\("2026-03-29T02:30:00"\)\.inTimeZone\("Europe\/Rome"\): the wall time "2026-03-29T02:30:00" does not exist in "Europe\/Rome", because its clocks move forward over it; choose another time\./,
    );
    expect(() => WaldeSchedule.once('2026-10-25T02:30:00').inTimeZone('Europe/Rome')).toThrow(
      /the wall time "2026-10-25T02:30:00" occurs twice in "Europe\/Rome", because its clocks move back behind it; choose another time\./,
    );
    // UTC has no clock change: nothing is ever skipped or repeated there.
    expect(WaldeSchedule.once('2026-03-29T02:30:00').inTimeZone('UTC').spec).toMatchObject({ instant: '2026-03-29T02:30:00Z' });
  });

  it('cron: six fields of the allowed characters with exactly one "?" among the day fields', () => {
    for (const expression of ['0 9 * * *', '0 9 * * * * *', '0 9 ? * ? *', '0 9 * * MON *', '0 9 ? * MON-FRI *; drop table', '', 42 as unknown as string]) {
      expect(() => WaldeSchedule.cron(expression), String(expression)).toThrow(WaldeValidationError);
    }
    expect(() => WaldeSchedule.cron('0 9 * * MON *')).toThrow(/WaldeSchedule\.cron\("0 9 \* \* MON \*"\): "schedule\.expression" has 0 "\?" among its day-of-month and day-of-week fields; exactly one of the two must carry it\./);
  });

  it('inTimeZone: a name Intl.DateTimeFormat accepts, refused with the hint', () => {
    for (const timeZone of ['Mars/Olympus', '', 'Europe', 1 as unknown as string]) {
      expect(() => WaldeSchedule.daily().at('08:00').inTimeZone(timeZone), String(timeZone)).toThrow(WaldeValidationError);
    }
    expect(() => WaldeSchedule.daily().at('08:00').inTimeZone('Mars/Olympus')).toThrow(
      /WaldeSchedule\.daily\(\)\.at\("08:00"\)\.inTimeZone\("Mars\/Olympus"\): "schedule\.timeZone" is "Mars\/Olympus", which is not a time zone Intl\.DateTimeFormat accepts; use a name such as "Europe\/Rome" or "UTC"\./,
    );
    expect(WaldeSchedule.daily().at('08:00').inTimeZone('UTC').spec).toMatchObject({ timeZone: 'UTC' });
  });

  it('is frozen as a builder, and answers a new value on every call', () => {
    expect(Object.isFrozen(WaldeSchedule)).toBe(true);
    expect(WaldeSchedule.daily().at('08:00').inTimeZone('UTC')).not.toBe(WaldeSchedule.daily().at('08:00').inTimeZone('UTC'));
  });
});

describe('describeSchedule', () => {
  it('renders a spec the push read, the same text the value answers', () => {
    expect(describeSchedule({ type: 'weekly', on: ['monday', 'friday'], at: '09:00', timeZone: 'Europe/Rome' })).toBe('every monday, friday at 09:00 Europe/Rome');
    expect(describeSchedule(WaldeSchedule.monthly().onLastDay().at('23:59').inTimeZone('UTC').spec)).toBe('every month on the last day at 23:59 UTC');
  });

  it('refuses a type it does not know', () => {
    expect(() => describeSchedule({ type: 'hourly' } as never)).toThrow(/Unknown schedule type: hourly/);
  });
});
