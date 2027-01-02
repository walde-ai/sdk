import { WaldeValidationError } from '@/sdk/domain/errors';
import {
  SCHEDULE_INTERVAL_UNITS,
  SCHEDULE_WEEKDAYS,
  type ScheduleIntervalUnit,
  type ScheduleSpecValidation,
  type WaldeScheduleSpec,
  validateScheduleSpec,
} from '@/sdk/domain/entities/schedule-spec';
import { resolveLocalTime } from '@/sdk/domain/entities/resolve-local-time';
import { SCHEDULE_BRAND, type WaldeScheduleValue } from '@/sdk/domain/entities/task-trigger';

/** The days a weekly schedule names. */
export type WaldeWeekday = 'monday' | 'tuesday' | 'wednesday' | 'thursday' | 'friday' | 'saturday' | 'sunday';

/** Every weekday a weekly schedule accepts, from Monday. */
export const WALDE_WEEKDAYS: readonly WaldeWeekday[] = Object.freeze([
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
]);

const SINGULAR_UNIT: Readonly<Record<ScheduleIntervalUnit, string>> = Object.freeze({
  minutes: 'minute',
  hours: 'hour',
  days: 'day',
});

/**
 * A schedule as a Task declares it: a frozen value carrying the brand of the
 * builder, the spec the manifest and the platform's rule read, and, after
 * `withInput`, the static input every tick delivers.
 *
 * `TInput` is the static input the schedule delivers, `undefined` when it
 * carries none: the tie between a trigger and its Task's sources compares it
 * with the input the schedule source declares.
 */
export interface WaldeSchedule<TInput = undefined> extends WaldeScheduleValue<TInput> {
  /** The schedule as the sentence a developer would say about it: `every day at 08:00 Europe/Rome`. */
  describe(): string;
  /** The same schedule with a static input, which every tick delivers as the Task's input. */
  withInput<const T>(input: T): WaldeSchedule<T>;
}

/** The interval step: `every(15)` waits for its unit, which completes the schedule; an interval names no time zone. */
export interface WaldeScheduleEveryStep {
  minutes(): WaldeSchedule;
  hours(): WaldeSchedule;
  days(): WaldeSchedule;
}

/** The time-of-day step of a calendar schedule: `daily()`, or a weekly or monthly schedule with its days chosen. */
export interface WaldeScheduleAtStep {
  /** The wall-clock time of the day, `HH:MM`, 24 hours. */
  at(time: string): WaldeScheduleTimeZoneStep;
}

/** The weekday step of a weekly schedule. */
export interface WaldeScheduleWeeklyStep {
  /** The days the schedule runs on, one to seven, each once. */
  on(...weekdays: WaldeWeekday[]): WaldeScheduleAtStep;
}

/** The day step of a monthly schedule: a day of the month, or the last one. */
export interface WaldeScheduleMonthlyStep {
  /** The day of the month, 1 to 31. A month without that day (February 30) simply does not run. */
  onDay(day: number): WaldeScheduleAtStep;
  /** The last day of whatever the month holds. */
  onLastDay(): WaldeScheduleAtStep;
}

/**
 * The completing step of a calendar schedule. A calendar schedule names a
 * wall-clock time, which means nothing without its zone, so the value exists
 * only after `inTimeZone`: the compiler refuses a schedule that never named
 * one.
 */
export interface WaldeScheduleTimeZoneStep {
  /** The IANA name of the zone the wall-clock times belong to, as `Europe/Rome` or `UTC`. */
  inTimeZone(timeZone: string): WaldeSchedule;
}

/** The zone step of a `once` schedule, which resolves its wall time to one instant. */
export interface WaldeScheduleOnceStep {
  /**
   * The zone the wall time is read in. The instant is resolved here, in the
   * SDK: a wall time the zone's clocks skip, or show twice, is refused.
   */
  inTimeZone(timeZone: string): WaldeSchedule;
}

/** The zone step of a cron schedule. */
export interface WaldeScheduleCronStep {
  inTimeZone(timeZone: string): WaldeSchedule;
}

/** The entry points of the schedule builder: six kinds, each a step chain that ends in a `WaldeSchedule`. */
export interface WaldeScheduleBuilder {
  /**
   * An elapsed-time interval: `every(15).minutes()` runs fifteen minutes
   * after the schedule is created and then every fifteen minutes, never on a
   * quarter hour. `every` is 1 to 525600.
   */
  every(every: number): WaldeScheduleEveryStep;
  /** Every day at a wall-clock time. */
  daily(): WaldeScheduleAtStep;
  /** On the weekdays chosen, at a wall-clock time. */
  weekly(): WaldeScheduleWeeklyStep;
  /** Every month, on a day of the month or on the last one. */
  monthly(): WaldeScheduleMonthlyStep;
  /** Once, at a local wall time of the form `yyyy-mm-ddThh:mm:ss`. */
  once(local: string): WaldeScheduleOnceStep;
  /**
   * A six-field cron expression (`cron('0 9 ? * MON-FRI *')`), the escape
   * hatch of the calendar forms. Walde checks its shape and the range of
   * its numbers; the platform stays the judge of its meaning.
   */
  cron(expression: string): WaldeScheduleCronStep;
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

/** How a step's argument appears in its label: a string in quotes, as it was written; anything else as it prints. */
function shown(value: unknown): string {
  return typeof value === 'string' ? describe(value) : String(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

type ScheduleRefusal = Extract<ScheduleSpecValidation, { ok: false }>;

/**
 * The refusal of a step whose argument broke the rule: it names the step as
 * it was written, the field and the reason the rule gives.
 */
function refusalOf(step: string, refusal: ScheduleRefusal): WaldeValidationError {
  return new WaldeValidationError(`WaldeSchedule.${step}: "${refusal.field}" ${refusal.message}.`, {
    step,
    field: refusal.field,
  });
}

/**
 * Checks one argument of a step with the platform's rule, over the smallest
 * spec that carries it. The spec is completed with well-formed values for
 * every other member, so a refusal always names the argument's own field;
 * the completed schedule is validated whole when the chain ends.
 */
function checkArgument(step: string, spec: WaldeScheduleSpec, field: string): void {
  const validation = validateScheduleSpec(spec);
  if (!validation.ok && validation.field !== field) {
    throw new Error(`The rule refused "${validation.field}" where "${field}" was expected for the step "${step}"`);
  }
  if (!validation.ok) {
    throw refusalOf(step, validation);
  }
}

/** Runs the rule over the spec a chain assembled, and builds the frozen value from what it validated. */
function build<TInput>(step: string, spec: WaldeScheduleSpec, input: TInput | undefined): WaldeSchedule<TInput> {
  const validation = validateScheduleSpec(spec);
  if (!validation.ok) {
    throw refusalOf(step, validation);
  }
  const validated = validation.spec;
  const value: WaldeSchedule<TInput> = {
    [SCHEDULE_BRAND]: true,
    spec: Object.freeze({ ...validated }) as WaldeScheduleSpec,
    ...(input !== undefined ? { input } : {}),
    describe: (): string => describeSchedule(validated),
    withInput: <const T>(staticInput: T): WaldeSchedule<T> => build<T>('withInput()', validated, staticInputOf(staticInput) as T),
  };
  return Object.freeze(value) as WaldeSchedule<TInput>;
}

/** The static input of a schedule: a plain object, the one shape a tick delivers as the Task's input. */
function staticInputOf(input: unknown): unknown {
  if (!isRecord(input)) {
    throw new WaldeValidationError(
      `WaldeSchedule.withInput(): a static input must be a plain object; received ${describe(input)}.`,
      { input },
    );
  }
  return input;
}

function intervalSchedule(every: number, unit: ScheduleIntervalUnit): WaldeSchedule {
  return build<undefined>(`every(${every}).${unit}()`, { type: 'interval', every, unit }, undefined);
}

/** The completing step of a calendar schedule whose every member but the zone is known. */
function timeZoneStep(spec: Record<string, unknown>, step: string): WaldeScheduleTimeZoneStep {
  return Object.freeze({
    inTimeZone(timeZone: string): WaldeSchedule {
      checkArgument(`${step}.inTimeZone(${shown(timeZone)})`, { type: 'daily', at: '00:00', timeZone }, 'schedule.timeZone');
      return build<undefined>(`${step}.inTimeZone(${shown(timeZone)})`, { ...spec, timeZone } as WaldeScheduleSpec, undefined);
    },
  });
}

/** The time-of-day step of a calendar schedule whose days are known. */
function atStep(spec: Record<string, unknown>, step: string): WaldeScheduleAtStep {
  return Object.freeze({
    at(time: string): WaldeScheduleTimeZoneStep {
      checkArgument(`${step}.at(${shown(time)})`, { type: 'daily', at: time, timeZone: 'UTC' }, 'schedule.at');
      return timeZoneStep({ ...spec, at: time }, `${step}.at(${shown(time)})`);
    },
  });
}

/**
 * The schedule as a sentence, from its spec. The one source of the trigger
 * summary of a push, of the `walde dev` startup lines and of the scaffold's
 * output.
 */
export function describeSchedule(spec: WaldeScheduleSpec): string {
  switch (spec.type) {
    case 'interval':
      return `every ${spec.every} ${spec.every === 1 ? SINGULAR_UNIT[spec.unit] : spec.unit}`;
    case 'daily':
      return `every day at ${spec.at} ${spec.timeZone}`;
    case 'weekly':
      return `every ${spec.on.join(', ')} at ${spec.at} ${spec.timeZone}`;
    case 'monthly':
      return `every month on ${'onDay' in spec ? `day ${spec.onDay}` : 'the last day'} at ${spec.at} ${spec.timeZone}`;
    case 'once':
      return `once at ${spec.local} ${spec.timeZone}`;
    case 'cron':
      return `cron(${spec.expression}) ${spec.timeZone}`;
    default:
      throw new Error(`Unknown schedule type: ${String((spec as { type?: unknown }).type)}`);
  }
}

/**
 * The builder chain that produces a spec, as source a scaffold writes:
 * `WaldeSchedule.daily().at('08:00').inTimeZone('Europe/Rome')`. The
 * inverse of the builder, for the spec the manifest carries.
 */
export function renderScheduleSource(spec: WaldeScheduleSpec): string {
  switch (spec.type) {
    case 'interval':
      return `WaldeSchedule.every(${spec.every}).${spec.unit}()`;
    case 'daily':
      return `WaldeSchedule.daily().at('${spec.at}').inTimeZone('${spec.timeZone}')`;
    case 'weekly':
      return `WaldeSchedule.weekly().on(${spec.on.map((weekday) => `'${weekday}'`).join(', ')}).at('${spec.at}').inTimeZone('${spec.timeZone}')`;
    case 'monthly':
      return `WaldeSchedule.monthly().${'onDay' in spec ? `onDay(${spec.onDay})` : 'onLastDay()'}.at('${spec.at}').inTimeZone('${spec.timeZone}')`;
    case 'once':
      return `WaldeSchedule.once('${spec.local}').inTimeZone('${spec.timeZone}')`;
    case 'cron':
      return `WaldeSchedule.cron('${spec.expression}').inTimeZone('${spec.timeZone}')`;
    default:
      throw new Error(`Unknown schedule type: ${String((spec as { type?: unknown }).type)}`);
  }
}

/**
 * `WaldeSchedule`: the schedule builder. The six entry points answer step
 * objects whose types permit only the next call, every call validates its
 * argument when it runs and throws `WaldeValidationError` naming the value,
 * and the last call of a chain runs the platform's rule over the assembled
 * spec and builds the frozen value.
 *
 * A calendar schedule is a step until `inTimeZone` completes it, so the
 * compiler refuses `WaldeSchedule.daily().at('08:00')` where a schedule is
 * due. An interval is complete at its unit and names no zone.
 */
export const WaldeSchedule: WaldeScheduleBuilder = Object.freeze({
  every(every: number): WaldeScheduleEveryStep {
    checkArgument(`every(${shown(every)})`, { type: 'interval', every, unit: SCHEDULE_INTERVAL_UNITS[0] }, 'schedule.every');
    return Object.freeze({
      minutes: (): WaldeSchedule => intervalSchedule(every, 'minutes'),
      hours: (): WaldeSchedule => intervalSchedule(every, 'hours'),
      days: (): WaldeSchedule => intervalSchedule(every, 'days'),
    });
  },
  daily(): WaldeScheduleAtStep {
    return atStep({ type: 'daily' }, 'daily()');
  },
  weekly(): WaldeScheduleWeeklyStep {
    return Object.freeze({
      on(...weekdays: WaldeWeekday[]): WaldeScheduleAtStep {
        checkArgument(`weekly().on(${weekdays.map(shown).join(', ')})`, { type: 'weekly', on: weekdays, at: '00:00', timeZone: 'UTC' }, 'schedule.on');
        const sorted = SCHEDULE_WEEKDAYS.filter((weekday) => weekdays.includes(weekday as WaldeWeekday));
        return atStep({ type: 'weekly', on: sorted }, `weekly().on(${weekdays.map(shown).join(', ')})`);
      },
    });
  },
  monthly(): WaldeScheduleMonthlyStep {
    return Object.freeze({
      onDay(day: number): WaldeScheduleAtStep {
        checkArgument(`monthly().onDay(${shown(day)})`, { type: 'monthly', onDay: day, at: '00:00', timeZone: 'UTC' }, 'schedule.onDay');
        return atStep({ type: 'monthly', onDay: day }, `monthly().onDay(${shown(day)})`);
      },
      onLastDay(): WaldeScheduleAtStep {
        return atStep({ type: 'monthly', lastDay: true }, 'monthly().onLastDay()');
      },
    });
  },
  once(local: string): WaldeScheduleOnceStep {
    // The wall time is checked with the instant it would name in UTC, so a
    // refusal names the wall time alone; the real instant is resolved by the zone.
    checkArgument(`once(${shown(local)})`, { type: 'once', local, instant: `${local}Z`, timeZone: 'UTC' }, 'schedule.local');
    return Object.freeze({
      inTimeZone(timeZone: string): WaldeSchedule {
        const step = `once(${shown(local)}).inTimeZone(${shown(timeZone)})`;
        checkArgument(step, { type: 'daily', at: '00:00', timeZone }, 'schedule.timeZone');
        const resolution = resolveLocalTime(local, timeZone);
        if (resolution.kind === 'non-existent') {
          throw new WaldeValidationError(
            `WaldeSchedule.${step}: the wall time "${local}" does not exist in "${timeZone}", because its clocks move forward over it; choose another time.`,
            { step, local, timeZone },
          );
        }
        if (resolution.kind === 'ambiguous') {
          throw new WaldeValidationError(
            `WaldeSchedule.${step}: the wall time "${local}" occurs twice in "${timeZone}", because its clocks move back behind it; choose another time.`,
            { step, local, timeZone },
          );
        }
        return build<undefined>(step, { type: 'once', local, instant: resolution.instant, timeZone }, undefined);
      },
    });
  },
  cron(expression: string): WaldeScheduleCronStep {
    checkArgument(`cron(${shown(expression)})`, { type: 'cron', expression, timeZone: 'UTC' }, 'schedule.expression');
    return timeZoneStep({ type: 'cron', expression }, `cron(${shown(expression)})`);
  },
});
