import { describe, expect, it } from 'vitest';

import { describeDuration, parseWaldeDuration, writeWaldeDuration } from '../walde-duration';

describe('parseWaldeDuration', () => {
  it('answers the seconds of a whole number followed by one unit', () => {
    expect(parseWaldeDuration('45s')).toBe(45);
    expect(parseWaldeDuration('10m')).toBe(600);
    expect(parseWaldeDuration('2h')).toBe(7200);
    expect(parseWaldeDuration('90m')).toBe(5400);
    expect(parseWaldeDuration('3d')).toBe(259_200);
  });

  it('reads the format alone and leaves the range to its caller', () => {
    expect(parseWaldeDuration('0s')).toBe(0);
    expect(parseWaldeDuration('1000h')).toBe(3_600_000);
  });

  it.each([
    '', 's', '10', '10 m', ' 10m', '10m ', '10m\n', '+10m', '-10m', '010m', '00s', '1.5m', '1e3s', '10M', '10ms', '1D', '1w', '1h30m', '1m 30s',
    10, null, undefined, {}, ['10m'],
  ])('refuses %j', (value) => {
    expect(parseWaldeDuration(value)).toBeNull();
  });
});

describe('writeWaldeDuration', () => {
  it.each([[1, '1s'], [30, '30s'], [90, '90s'], [600, '10m'], [5400, '90m'], [7200, '2h'], [86_400, '1d'], [31_536_000, '365d']])('writes %i seconds as %s, which reads back', (seconds, text) => {
    expect(writeWaldeDuration(seconds)).toBe(text);
    expect(parseWaldeDuration(text)).toBe(seconds);
  });
});

describe('describeDuration', () => {
  it.each([[3600, '1 hour'], [7200, '2 hours'], [5400, '90 minutes'], [86_400, '1 day'], [60, '1 minute'], [61, '61 seconds']])('says %i seconds as %s', (seconds, text) => {
    expect(describeDuration(seconds)).toBe(text);
  });
});
