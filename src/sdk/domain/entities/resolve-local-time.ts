import { WaldeValidationError } from '@/sdk/domain/errors';
import { isAcceptedTimeZone } from '@/sdk/domain/entities/schedule-spec';

/**
 * What a wall-clock time in a time zone resolves to: the one instant it
 * names, or the fact that the zone's clocks never show it (they moved
 * forward over it), or that they show it twice (they moved back behind it).
 */
export type LocalTimeResolution =
  | { readonly kind: 'instant'; readonly instant: string }
  | { readonly kind: 'non-existent' }
  | { readonly kind: 'ambiguous'; readonly first: string; readonly second: string };

const LOCAL_WALL_TIME_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})$/;
const INSTANT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

const HOUR_MS = 3_600_000;
/**
 * Zone offsets run from -12 to +14 hours, so every instant a wall time can
 * name lies in the 26 hours this window covers around the wall time read as
 * if it were UTC. The offsets are sampled across it every six hours, which
 * finds both sides of a clock change: no zone moves its clocks twice within
 * 26 hours.
 */
const SEARCH_BEFORE_MS = 14 * HOUR_MS;
const SEARCH_AFTER_MS = 12 * HOUR_MS;
const SAMPLE_STEP_MS = 6 * HOUR_MS;

/** The UTC instant of a wall-clock date and time, with years below 100 read as themselves. */
function utcMsOf(parts: { readonly year: number; readonly month: number; readonly day: number; readonly hour: number; readonly minute: number; readonly second: number }): number {
  const date = new Date(0);
  date.setUTCFullYear(parts.year, parts.month - 1, parts.day);
  date.setUTCHours(parts.hour, parts.minute, parts.second, 0);
  return date.getTime();
}

/**
 * The wall clock of `timeZone` at `instantMs`, read as if it were UTC: the
 * difference between it and `instantMs` is the zone's offset there. Uses
 * `Intl.DateTimeFormat` alone, so the module stays browser-safe and
 * dependency-free.
 */
function wallMsInZone(instantMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(instantMs));
  const read = (type: string): number => {
    const part = parts.find((candidate) => candidate.type === type);
    if (part === undefined) {
      throw new Error(`Intl.DateTimeFormat answered no "${type}" for the time zone "${timeZone}"`);
    }
    return Number(part.value);
  };
  return utcMsOf({ year: read('year'), month: read('month'), day: read('day'), hour: read('hour'), minute: read('minute'), second: read('second') });
}

/** The offset of `timeZone` at `instantMs`, in milliseconds east of UTC. */
function offsetMsAt(instantMs: number, timeZone: string): number {
  return wallMsInZone(instantMs, timeZone) - instantMs;
}

function toInstant(instantMs: number): string {
  return new Date(instantMs).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/**
 * Resolves a wall-clock time of the form `yyyy-mm-ddThh:mm:ss` in `timeZone`
 * to the instant it names.
 *
 * The offset at the instant guessed from the wall time is read back, the
 * instant is corrected once, and the answer is checked by the round trip: a
 * wall time that no instant shows in the zone does not exist, and one that
 * two instants show occurs twice, as `first` and `second` in order.
 *
 * Throws `WaldeValidationError` for a wall time that is not of the form or
 * not a calendar date, and for a name `Intl.DateTimeFormat` does not accept.
 */
export function resolveLocalTime(local: string, timeZone: string): LocalTimeResolution {
  const match = LOCAL_WALL_TIME_PATTERN.exec(local);
  if (match === null) {
    throw new WaldeValidationError(`"${local}" is not a wall time of the form yyyy-mm-ddThh:mm:ss.`, { local });
  }
  if (!isAcceptedTimeZone(timeZone)) {
    throw new WaldeValidationError(`"${timeZone}" is not a time zone Intl.DateTimeFormat accepts; use a name such as "Europe/Rome" or "UTC".`, { timeZone });
  }

  const wall = {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
    hour: Number(match[4]),
    minute: Number(match[5]),
    second: Number(match[6]),
  };
  const wallMs = utcMsOf(wall);
  const probe = new Date(wallMs);
  // A date such as 2026-02-30 rolls over to March; the wall time must name
  // a calendar date and a time of day exactly.
  if (
    probe.getUTCFullYear() !== wall.year || probe.getUTCMonth() !== wall.month - 1 || probe.getUTCDate() !== wall.day
    || probe.getUTCHours() !== wall.hour || probe.getUTCMinutes() !== wall.minute || probe.getUTCSeconds() !== wall.second
  ) {
    throw new WaldeValidationError(`"${local}" is not a calendar date and a time of day.`, { local });
  }

  // Every offset the zone holds in the window, sampled across it.
  const offsets = new Set<number>();
  for (let sample = wallMs - SEARCH_BEFORE_MS; sample <= wallMs + SEARCH_AFTER_MS; sample += SAMPLE_STEP_MS) {
    offsets.add(offsetMsAt(sample, timeZone));
  }

  // Each offset proposes the instant that would show the wall time under it;
  // a proposal is kept when the zone really is at that offset there.
  const instants = [...offsets]
    .map((offset) => wallMs - offset)
    .filter((instantMs) => offsetMsAt(instantMs, timeZone) + instantMs === wallMs)
    .sort((left, right) => left - right);

  if (instants.length === 0) {
    return { kind: 'non-existent' };
  }
  if (instants.length === 1) {
    return { kind: 'instant', instant: toInstant(instants[0]) };
  }
  return { kind: 'ambiguous', first: toInstant(instants[0]), second: toInstant(instants[instants.length - 1]) };
}

/** Whether `value` is an instant of the form `yyyy-mm-ddThh:mm:ssZ`. */
export function isUtcInstant(value: unknown): value is string {
  return typeof value === 'string' && INSTANT_PATTERN.test(value);
}
