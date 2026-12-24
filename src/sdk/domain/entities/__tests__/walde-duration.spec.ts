import { describe, expect, it } from 'vitest';

import { parseWaldeDuration } from '../walde-duration';

describe('parseWaldeDuration', () => {
  it('answers the seconds of a whole number followed by one unit', () => {
    expect(parseWaldeDuration('45s')).toBe(45);
    expect(parseWaldeDuration('10m')).toBe(600);
    expect(parseWaldeDuration('2h')).toBe(7200);
    expect(parseWaldeDuration('90m')).toBe(5400);
  });

  it('reads the format alone and leaves the range to its caller', () => {
    expect(parseWaldeDuration('0s')).toBe(0);
    expect(parseWaldeDuration('1000h')).toBe(3_600_000);
  });

  it.each([
    '', 's', '10', '10 m', ' 10m', '10m ', '10m\n', '+10m', '-10m', '010m', '00s', '1.5m', '1e3s', '10M', '10ms', '1d', '1h30m', '1m 30s',
    10, null, undefined, {}, ['10m'],
  ])('refuses %j', (value) => {
    expect(parseWaldeDuration(value)).toBeNull();
  });
});
