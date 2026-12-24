const FIRST_DELAY_MS = 1_000;
const LONGEST_DELAY_MS = 30_000;

/**
 * How long to wait before the attempt that follows `failures` failures in a
 * row: 1, 2, 4, 8, 16 and then 30 seconds, each drawn between half of the
 * value and the whole, so pages that lost one server do not return together.
 */
export function feedRetryDelayMs(failures: number, random: () => number): number {
  const whole = Math.min(LONGEST_DELAY_MS, FIRST_DELAY_MS * 2 ** (failures - 1));
  return whole / 2 + (whole / 2) * random();
}
