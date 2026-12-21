import { describe, expect, it } from 'vitest';

import { resolveLocalTime } from '../resolve-local-time';
import { WaldeValidationError } from '@/sdk/domain/errors';

/**
 * A wall time in a zone resolves to the instant it names with `Intl` alone:
 * the offset at the guessed instant is read back, the instant corrected
 * once, and the round trip decides between one instant, none and two
 * (spec `issues/2026-12-15-scheduled-event-triggers`, part 2).
 */
describe('resolveLocalTime', () => {
  it('resolves a wall time of a zone with no clock change to its instant', () => {
    expect(resolveLocalTime('2026-12-31T23:00:00', 'Europe/Rome')).toEqual({ kind: 'instant', instant: '2026-12-31T22:00:00Z' });
    expect(resolveLocalTime('2026-12-31T23:00:00', 'UTC')).toEqual({ kind: 'instant', instant: '2026-12-31T23:00:00Z' });
  });

  it('reads the wall time with the offset in force on that date, not the one of today', () => {
    expect(resolveLocalTime('2026-06-15T12:00:00', 'Europe/Rome')).toEqual({ kind: 'instant', instant: '2026-06-15T10:00:00Z' });
    expect(resolveLocalTime('2026-01-15T12:00:00', 'Europe/Rome')).toEqual({ kind: 'instant', instant: '2026-01-15T11:00:00Z' });
  });

  it('answers non-existent for a wall time a spring-forward skips', () => {
    // Europe/Rome moves its clocks from 02:00 to 03:00 on 2026-03-29.
    expect(resolveLocalTime('2026-03-29T02:30:00', 'Europe/Rome')).toEqual({ kind: 'non-existent' });
    // New York moves its clocks from 02:00 to 03:00 on 2026-03-08.
    expect(resolveLocalTime('2026-03-08T02:59:59', 'America/New_York')).toEqual({ kind: 'non-existent' });
  });

  it('answers ambiguous, with both occurrences in order, for a wall time a fall-back repeats', () => {
    // Europe/Rome moves its clocks from 03:00 back to 02:00 on 2026-10-25.
    expect(resolveLocalTime('2026-10-25T02:30:00', 'Europe/Rome')).toEqual({
      kind: 'ambiguous',
      first: '2026-10-25T00:30:00Z',
      second: '2026-10-25T01:30:00Z',
    });
  });

  it('resolves the instants around a clock change, which exist once each', () => {
    expect(resolveLocalTime('2026-03-29T01:59:59', 'Europe/Rome')).toEqual({ kind: 'instant', instant: '2026-03-29T00:59:59Z' });
    expect(resolveLocalTime('2026-03-29T03:00:00', 'Europe/Rome')).toEqual({ kind: 'instant', instant: '2026-03-29T01:00:00Z' });
    expect(resolveLocalTime('2026-10-25T01:59:59', 'Europe/Rome')).toEqual({ kind: 'instant', instant: '2026-10-24T23:59:59Z' });
    expect(resolveLocalTime('2026-10-25T03:00:00', 'Europe/Rome')).toEqual({ kind: 'instant', instant: '2026-10-25T02:00:00Z' });
  });

  it('resolves a zone whose offset is not a whole hour', () => {
    expect(resolveLocalTime('2026-12-31T23:00:00', 'Asia/Kolkata')).toEqual({ kind: 'instant', instant: '2026-12-31T17:30:00Z' });
    expect(resolveLocalTime('2026-12-31T23:00:00', 'Asia/Kathmandu')).toEqual({ kind: 'instant', instant: '2026-12-31T17:15:00Z' });
    // Lord Howe moves its clocks by thirty minutes.
    // +11:00 in its summer, +10:30 in its winter.
    expect(resolveLocalTime('2026-01-15T12:00:00', 'Australia/Lord_Howe')).toEqual({ kind: 'instant', instant: '2026-01-15T01:00:00Z' });
    expect(resolveLocalTime('2026-06-15T12:00:00', 'Australia/Lord_Howe')).toEqual({ kind: 'instant', instant: '2026-06-15T01:30:00Z' });
  });

  it('refuses a wall time that is not of the form, not a calendar date, or not a time of day, naming it', () => {
    for (const local of ['2026-12-31', '2026-12-31 23:00:00', '2026-12-31T23:00', '2026-02-30T10:00:00', '2026-13-01T10:00:00', '2026-12-31T24:00:00', '2026-12-31T23:60:00']) {
      expect(() => resolveLocalTime(local, 'UTC'), local).toThrow(WaldeValidationError);
      expect(() => resolveLocalTime(local, 'UTC'), local).toThrow(/is not a (wall time of the form|calendar date and a time of day)/);
    }
  });

  it('refuses a zone Intl.DateTimeFormat does not accept, with the hint', () => {
    expect(() => resolveLocalTime('2026-12-31T23:00:00', 'Mars/Olympus')).toThrow(/"Mars\/Olympus" is not a time zone Intl\.DateTimeFormat accepts; use a name such as "Europe\/Rome" or "UTC"/);
  });
});
