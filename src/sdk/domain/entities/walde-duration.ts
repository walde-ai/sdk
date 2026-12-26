/** A duration as the authoring surface writes it: a whole number and one unit, such as `'45s'`, `'10m'`, `'2h'` or `'3d'`. */
export type WaldeDuration = `${number}s` | `${number}m` | `${number}h` | `${number}d`;

const DURATION_PATTERN = /^(0|[1-9][0-9]*)([smhd])$/;

const UNIT_NAMES: readonly (readonly [number, string])[] = [[86_400, 'day'], [3600, 'hour'], [60, 'minute'], [1, 'second']];

const SECONDS_PER_UNIT: Readonly<Record<string, number>> = Object.freeze({ s: 1, m: 60, h: 3600, d: 86_400 });

/**
 * The seconds of a duration, or `null` for a value that is not one: a whole
 * number without sign, leading zero, fraction or spaces, followed by one of
 * `s`, `m`, `h` and `d`. It is the one duration rule of the product, so it
 * decides the format alone: each caller checks its own range afterwards.
 */
export function parseWaldeDuration(value: unknown): number | null {
  if (typeof value !== 'string') {
    return null;
  }
  const match = DURATION_PATTERN.exec(value);
  return match === null ? null : Number(match[1]) * SECONDS_PER_UNIT[match[2]];
}

/** A positive number of seconds as the authoring surface writes it, in the largest unit that divides it: `10m`, `90s`. */
export function writeWaldeDuration(seconds: number): WaldeDuration {
  const [unit, size] = Object.entries(SECONDS_PER_UNIT).reverse().find(([, unitSeconds]) => seconds % unitSeconds === 0)!;
  return `${seconds / size}${unit}` as WaldeDuration;
}

/** A positive number of seconds as a sentence says it, in the largest unit that divides it: `1 hour`, `90 minutes`. */
export function describeDuration(seconds: number): string {
  const [size, name] = UNIT_NAMES.find(([unitSeconds]) => seconds % unitSeconds === 0)!;
  const count = seconds / size;
  return `${count} ${name}${count === 1 ? '' : 's'}`;
}
