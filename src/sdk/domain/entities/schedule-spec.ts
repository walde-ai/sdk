/**
 * The structured schedule of a `schedule` trigger, as the deploy manifest of
 * `2026-12-16` and later carry it. This module is the one rule over the shape, and
 * the API keeps a copy of it (`packages/api/src/domain/entities/task/
 * schedule-spec.ts`) that a parity test holds to this one; it therefore
 * imports nothing.
 *
 * A schedule is one of six shapes, told apart by `type`:
 * - `interval`: `every` 1 to 525600 of a `unit` that is `minutes`, `hours`
 *   or `days`. An elapsed-time rule, so it names no time zone.
 * - `daily`: a wall-clock `at` (`HH:MM`, 24 hours) in a `timeZone`.
 * - `weekly`: one to seven distinct lowercase weekday names in `on`, an `at`
 *   and a `timeZone`.
 * - `monthly`: an `at` and a `timeZone`, with either `onDay` (1 to 31) or
 *   `lastDay: true`, never both and never neither.
 * - `once`: a `local` wall time (`yyyy-mm-ddThh:mm:ss`), the same wall time
 *   in UTC as `instant`, and the `timeZone` the wall time belongs to.
 * - `cron`: a six-field `expression` and a `timeZone`. No number in a field
 *   lies outside of what EventBridge Scheduler documents for it.
 *
 * A `timeZone` is an IANA name that `Intl.DateTimeFormat` accepts.
 */

/** The structured schedule of a schedule trigger, as the manifest carries it and as `WaldeSchedule` builds it. */
export type WaldeScheduleSpec = ScheduleSpec;

export type ScheduleIntervalUnit = 'minutes' | 'hours' | 'days';

export const SCHEDULE_INTERVAL_UNITS: readonly ScheduleIntervalUnit[] = Object.freeze([
  'minutes',
  'hours',
  'days',
]);

/** The largest `every` an interval schedule accepts: one year, in minutes. */
export const SCHEDULE_INTERVAL_MAX_EVERY = 525600;

export const SCHEDULE_WEEKDAYS: readonly string[] = Object.freeze([
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
]);

export interface IntervalScheduleSpec {
  readonly type: 'interval';
  readonly every: number;
  readonly unit: ScheduleIntervalUnit;
}

export interface DailyScheduleSpec {
  readonly type: 'daily';
  readonly at: string;
  readonly timeZone: string;
}

export interface WeeklyScheduleSpec {
  readonly type: 'weekly';
  /** The weekdays sorted from Monday. */
  readonly on: readonly string[];
  readonly at: string;
  readonly timeZone: string;
}

export type MonthlyScheduleSpec = { readonly type: 'monthly'; readonly at: string; readonly timeZone: string } & (
  | { readonly onDay: number }
  | { readonly lastDay: true }
);

export interface OnceScheduleSpec {
  readonly type: 'once';
  readonly local: string;
  readonly instant: string;
  readonly timeZone: string;
}

export interface CronScheduleSpec {
  readonly type: 'cron';
  readonly expression: string;
  readonly timeZone: string;
}

export type ScheduleSpec =
  | IntervalScheduleSpec
  | DailyScheduleSpec
  | WeeklyScheduleSpec
  | MonthlyScheduleSpec
  | OnceScheduleSpec
  | CronScheduleSpec;

export type ScheduleSpecType = ScheduleSpec['type'];

/**
 * What `validateScheduleSpec` answers: the validated spec, or the field that
 * broke the rule and a message that completes "… whose `<field>` …". Both
 * packages wrap the refusal in the error of their own layer.
 */
export type ScheduleSpecValidation =
  | { readonly ok: true; readonly spec: ScheduleSpec }
  | { readonly ok: false; readonly field: string; readonly message: string };

const SCHEDULE_TYPES: readonly ScheduleSpecType[] = Object.freeze([
  'interval',
  'daily',
  'weekly',
  'monthly',
  'once',
  'cron',
]);

/** The members each shape accepts beside `type`. A member outside them is refused, so a typo never passes silently. */
const MEMBERS_BY_TYPE: Readonly<Record<ScheduleSpecType, readonly string[]>> = Object.freeze({
  interval: Object.freeze(['every', 'unit']),
  daily: Object.freeze(['at', 'timeZone']),
  weekly: Object.freeze(['on', 'at', 'timeZone']),
  monthly: Object.freeze(['onDay', 'lastDay', 'at', 'timeZone']),
  once: Object.freeze(['local', 'instant', 'timeZone']),
  cron: Object.freeze(['expression', 'timeZone']),
});

const TIME_OF_DAY_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const LOCAL_WALL_TIME_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})$/;
const INSTANT_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})Z$/;
const CRON_FIELD_PATTERN = /^[0-9A-Za-z*?,/#LW-]+$/;
/** The day-of-month and day-of-week fields of a six-field expression. */
const CRON_DAY_FIELDS: readonly number[] = Object.freeze([2, 4]);
/** The numbers each field of a cron expression takes, in the order of the fields, as EventBridge Scheduler documents them. */
const CRON_FIELD_RANGES: readonly { readonly name: string; readonly minimum: number; readonly maximum: number }[] = Object.freeze([
  { name: 'minutes', minimum: 0, maximum: 59 },
  { name: 'hours', minimum: 0, maximum: 23 },
  { name: 'day-of-month', minimum: 1, maximum: 31 },
  { name: 'month', minimum: 1, maximum: 12 },
  { name: 'day-of-week', minimum: 1, maximum: 7 },
  { name: 'year', minimum: 1970, maximum: 2199 },
]);
/** A number of a cron field, alone or with the `L` or the `W` that may follow it. */
const CRON_NUMBER_PATTERN = /^(\d+)[LW]?$/;
const DAYS_BY_MONTH: readonly number[] = Object.freeze([31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function describe(value: unknown): string {
  if (value === undefined) {
    return 'nothing';
  }
  if (value === null) {
    return 'null';
  }
  if (typeof value === 'string') {
    return `"${value}"`;
  }
  if (Array.isArray(value)) {
    return 'an array';
  }
  return `${typeof value} ${String(value)}`;
}

function refused(field: string, message: string): ScheduleSpecValidation {
  return { ok: false, field: `schedule.${field}`, message };
}

function isIntegerBetween(value: unknown, minimum: number, maximum: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= minimum && value <= maximum;
}

/** Whether `timeZone` is a name `Intl.DateTimeFormat` accepts, as every IANA zone is. */
export function isAcceptedTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

/**
 * Whether a calendar date exists: the month is 1 to 12 and the day fits it,
 * February 29 included only in a leap year.
 */
function isCalendarDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12) {
    return false;
  }
  let daysInMonth = DAYS_BY_MONTH[month - 1];
  if (month === 2 && !(year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0))) {
    daysInMonth = 28;
  }
  return day >= 1 && day <= daysInMonth;
}

/** The wall-clock time `instant` names in `timeZone`, as `yyyy-mm-ddThh:mm:ss`. */
export function wallTimeInZone(instant: string, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(instant));
  const read = (type: string): string => {
    const part = parts.find((candidate) => candidate.type === type);
    if (part === undefined) {
      throw new Error(`Intl.DateTimeFormat answered no "${type}" for the time zone "${timeZone}"`);
    }
    return part.value;
  };
  return `${read('year').padStart(4, '0')}-${read('month')}-${read('day')}T${read('hour')}:${read('minute')}:${read('second')}`;
}

function readTimeZone(raw: Record<string, unknown>): ScheduleSpecValidation | string {
  const timeZone = raw.timeZone;
  if (typeof timeZone !== 'string' || timeZone.length === 0) {
    return refused('timeZone', `is ${describe(timeZone)}; it must be the name of a time zone`);
  }
  if (!isAcceptedTimeZone(timeZone)) {
    return refused(
      'timeZone',
      `is "${timeZone}", which is not a time zone Intl.DateTimeFormat accepts; use a name such as "Europe/Rome" or "UTC"`,
    );
  }
  return timeZone;
}

function readAt(raw: Record<string, unknown>): ScheduleSpecValidation | string {
  const at = raw.at;
  if (typeof at !== 'string' || !TIME_OF_DAY_PATTERN.test(at)) {
    return refused('at', `is ${describe(at)}; it must be a 24-hour time of the form HH:MM`);
  }
  return at;
}

function validateInterval(raw: Record<string, unknown>): ScheduleSpecValidation {
  const every = raw.every;
  if (!isIntegerBetween(every, 1, SCHEDULE_INTERVAL_MAX_EVERY)) {
    return refused('every', `is ${describe(every)}; it must be an integer from 1 to ${SCHEDULE_INTERVAL_MAX_EVERY}`);
  }
  const unit = raw.unit;
  if (typeof unit !== 'string' || !(SCHEDULE_INTERVAL_UNITS as readonly string[]).includes(unit)) {
    return refused('unit', `is ${describe(unit)}; a unit is ${SCHEDULE_INTERVAL_UNITS.join(', ')}`);
  }
  return { ok: true, spec: { type: 'interval', every, unit: unit as ScheduleIntervalUnit } };
}

function validateDaily(raw: Record<string, unknown>): ScheduleSpecValidation {
  const at = readAt(raw);
  if (typeof at !== 'string') {
    return at;
  }
  const timeZone = readTimeZone(raw);
  if (typeof timeZone !== 'string') {
    return timeZone;
  }
  return { ok: true, spec: { type: 'daily', at, timeZone } };
}

function validateWeekly(raw: Record<string, unknown>): ScheduleSpecValidation {
  const on = raw.on;
  if (!Array.isArray(on)) {
    return refused('on', `is ${describe(on)}; it must be an array of weekday names`);
  }
  const seen = new Set<string>();
  for (const weekday of on) {
    if (typeof weekday !== 'string' || !(SCHEDULE_WEEKDAYS as readonly string[]).includes(weekday)) {
      return refused('on', `contains ${describe(weekday)}; a weekday is one of ${SCHEDULE_WEEKDAYS.join(', ')}`);
    }
    if (seen.has(weekday)) {
      return refused('on', `names "${weekday}" more than once; a weekday appears once`);
    }
    seen.add(weekday);
  }
  if (on.length < 1 || on.length > SCHEDULE_WEEKDAYS.length) {
    return refused('on', `has ${on.length} entries; it must hold one to seven weekdays`);
  }
  const at = readAt(raw);
  if (typeof at !== 'string') {
    return at;
  }
  const timeZone = readTimeZone(raw);
  if (typeof timeZone !== 'string') {
    return timeZone;
  }
  const sorted = SCHEDULE_WEEKDAYS.filter((weekday) => seen.has(weekday));
  return { ok: true, spec: { type: 'weekly', on: Object.freeze([...sorted]), at, timeZone } };
}

function validateMonthly(raw: Record<string, unknown>): ScheduleSpecValidation {
  const onDay = raw.onDay;
  const lastDay = raw.lastDay;
  if (onDay !== undefined && lastDay !== undefined) {
    return refused('onDay', `and "schedule.lastDay" are both set; a monthly schedule names a day of the month or the last day`);
  }
  let day: { readonly onDay: number } | { readonly lastDay: true };
  if (lastDay !== undefined) {
    if (lastDay !== true) {
      return refused('lastDay', `is ${describe(lastDay)}; it is either true or absent`);
    }
    day = { lastDay: true };
  } else {
    if (!isIntegerBetween(onDay, 1, 31)) {
      return refused('onDay', `is ${describe(onDay)}; it must be an integer from 1 to 31, or set "schedule.lastDay" to true`);
    }
    day = { onDay };
  }
  const at = readAt(raw);
  if (typeof at !== 'string') {
    return at;
  }
  const timeZone = readTimeZone(raw);
  if (typeof timeZone !== 'string') {
    return timeZone;
  }
  return { ok: true, spec: { type: 'monthly', ...day, at, timeZone } };
}

function validateOnce(raw: Record<string, unknown>): ScheduleSpecValidation {
  const local = raw.local;
  if (typeof local !== 'string') {
    return refused('local', `is ${describe(local)}; it must be a local wall time of the form yyyy-mm-ddThh:mm:ss`);
  }
  const localParts = LOCAL_WALL_TIME_PATTERN.exec(local);
  if (localParts === null) {
    return refused('local', `is "${local}", which is not a wall time of the form yyyy-mm-ddThh:mm:ss`);
  }
  const instant = raw.instant;
  if (typeof instant !== 'string') {
    return refused('instant', `is ${describe(instant)}; it must be the UTC instant of the same wall time, of the form yyyy-mm-ddThh:mm:ssZ`);
  }
  const instantParts = INSTANT_PATTERN.exec(instant);
  if (instantParts === null) {
    return refused('instant', `is "${instant}", which is not a UTC instant of the form yyyy-mm-ddThh:mm:ssZ`);
  }
  if (!isCalendarDate(Number(localParts[1]), Number(localParts[2]), Number(localParts[3]))) {
    return refused('local', `is "${local}", which is not a calendar date`);
  }
  if (Number(localParts[4]) > 23 || Number(localParts[5]) > 59 || Number(localParts[6]) > 59) {
    return refused('local', `is "${local}", which is not a time of day`);
  }
  const timeZone = readTimeZone(raw);
  if (typeof timeZone !== 'string') {
    return timeZone;
  }
  // The instant is checked last: it must be the local wall time itself, read
  // in the zone, so a publisher cannot pair a wall time with another instant.
  if (Number.isNaN(Date.parse(instant)) || !isCalendarDate(Number(instantParts[1]), Number(instantParts[2]), Number(instantParts[3]))) {
    return refused('instant', `is "${instant}", which is not an instant`);
  }
  if (wallTimeInZone(instant, timeZone) !== local) {
    return refused(
      'instant',
      `is "${instant}", which is the wall time ${wallTimeInZone(instant, timeZone)} in ${timeZone} and not the local wall time "${local}"`,
    );
  }
  return { ok: true, spec: { type: 'once', local, instant, timeZone } };
}

/**
 * The first number of a cron expression that lies outside of its field, in
 * the words of a refusal, or null when every number is inside.
 *
 * It reads the values of a field: those of a list, and both ends of a range.
 * The step after a `/` and the week after a `#` are no values of the field,
 * and a name such as `MON` is no number, so EventBridge Scheduler alone
 * judges them.
 */
function cronNumberOutOfRange(fields: readonly string[]): string | null {
  for (const [index, { name, minimum, maximum }] of CRON_FIELD_RANGES.entries()) {
    const values = fields[index].split(',').flatMap((item) => item.split(/[/#]/)[0].split('-'));
    for (const value of values) {
      const number = CRON_NUMBER_PATTERN.exec(value)?.[1];
      if (number !== undefined && !isIntegerBetween(Number(number), minimum, maximum)) {
        return `has ${number} in its ${name} field, which takes ${minimum} to ${maximum}`;
      }
    }
  }
  return null;
}

function validateCron(raw: Record<string, unknown>): ScheduleSpecValidation {
  const expression = raw.expression;
  if (typeof expression !== 'string') {
    return refused('expression', `is ${describe(expression)}; it must be a six-field expression`);
  }
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 6) {
    return refused('expression', `has ${fields.length} fields; a schedule expression has six: minutes, hours, day of month, month, day of week and year`);
  }
  for (const field of fields) {
    if (field.length === 0 || !CRON_FIELD_PATTERN.test(field)) {
      return refused('expression', `contains the field "${field}", whose characters are not among letters, digits and * ? , / # L W -`);
    }
  }
  const questionMarks = CRON_DAY_FIELDS.filter((index) => fields[index].includes('?')).length;
  if (questionMarks !== 1) {
    return refused('expression', `has ${questionMarks} "?" among its day-of-month and day-of-week fields; exactly one of the two must carry it`);
  }
  const timeZone = readTimeZone(raw);
  if (typeof timeZone !== 'string') {
    return timeZone;
  }
  return { ok: true, spec: { type: 'cron', expression, timeZone } };
}

/** All of {@link validateScheduleSpec} but the ranges of a cron expression. */
function validateScheduleShape(input: unknown): ScheduleSpecValidation {
  if (!isRecord(input)) {
    return { ok: false, field: 'schedule', message: `is ${describe(input)}; it must be an object` };
  }
  const type = input.type;
  if (typeof type !== 'string' || !(SCHEDULE_TYPES as readonly string[]).includes(type)) {
    return refused('type', `is ${describe(type)}; a schedule type is ${SCHEDULE_TYPES.join(', ')}`);
  }
  for (const key of Object.keys(input)) {
    if (key !== 'type' && !(MEMBERS_BY_TYPE[type as ScheduleSpecType] as readonly string[]).includes(key)) {
      return refused(key, `is not a member of a "${type}" schedule`);
    }
  }

  switch (type) {
    case 'interval':
      return validateInterval(input);
    case 'daily':
      return validateDaily(input);
    case 'weekly':
      return validateWeekly(input);
    case 'monthly':
      return validateMonthly(input);
    case 'once':
      return validateOnce(input);
    case 'cron':
      return validateCron(input);
    default:
      throw new Error(`Unknown schedule type: ${String(type)}`);
  }
}

/**
 * The rule over a schedule spec. Answers the validated spec, with the
 * weekdays of a weekly schedule sorted from Monday, or the first field that
 * broke the rule and why.
 */
export function validateScheduleSpec(input: unknown): ScheduleSpecValidation {
  const validation = validateScheduleShape(input);
  if (!validation.ok || validation.spec.type !== 'cron') {
    return validation;
  }
  const outOfRange = cronNumberOutOfRange(validation.spec.expression.trim().split(/\s+/));
  return outOfRange === null ? validation : refused('expression', outOfRange);
}
