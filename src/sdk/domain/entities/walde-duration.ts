/** A duration as the authoring surface writes it: a whole number and one unit, such as `'45s'`, `'10m'` or `'2h'`. */
export type WaldeDuration = `${number}s` | `${number}m` | `${number}h`;

const DURATION_PATTERN = /^(0|[1-9][0-9]*)([smh])$/;

const SECONDS_PER_UNIT: Readonly<Record<string, number>> = Object.freeze({ s: 1, m: 60, h: 3600 });

/**
 * The seconds of a duration, or `null` for a value that is not one: a whole
 * number without sign, leading zero, fraction or spaces, followed by one of
 * `s`, `m` and `h`. It is the one duration rule of the product, so it
 * decides the format alone: each caller checks its own range afterwards.
 */
export function parseWaldeDuration(value: unknown): number | null {
  if (typeof value !== 'string') {
    return null;
  }
  const match = DURATION_PATTERN.exec(value);
  return match === null ? null : Number(match[1]) * SECONDS_PER_UNIT[match[2]];
}
