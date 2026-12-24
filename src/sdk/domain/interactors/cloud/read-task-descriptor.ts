import path from 'path';

import { validateScheduleSpec } from '@/sdk/domain/entities/schedule-spec';
import { resolveLocalTime } from '@/sdk/domain/entities/resolve-local-time';
import { SCHEDULE_BRAND, TRIGGER_BRAND } from '@/sdk/domain/entities/task-trigger';
import type { TaskKind } from '@/sdk/domain/entities/task-context';
import { formatIssueList } from '@/sdk/domain/entities/input-issues';
import type { WaldeInputSchema, WaldeInputSchemaResult } from '@/sdk/domain/entities/task-input';
import {
  EVENT_BRAND,
  EVENT_NAME_MAX_LENGTH,
  EVENT_NAME_PATTERN,
  RESERVED_OP_PREFIXES,
  isWaldeEventName,
  reservedOpPrefixOf,
} from '@/sdk/domain/entities/walde-event';
import { type DeclaredApiPath, readDeclaredApiPath } from '@/sdk/domain/entities/cloud-api-custom-path';
import { readApiEnvironmentDeclarations } from '@/sdk/domain/entities/environment';
import type { EnvironmentDeclarer } from '@/sdk/domain/entities/environment';
import {
  PUBLIC_CLOUD_API_AUTH_RULE,
  readApiAuth,
  type ReadApiAuthParams,
} from '@/sdk/domain/entities/cloud-api-auth-rule';
import { declaresRawRequest, rawRequestRefusal } from '@/sdk/domain/entities/raw-request';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import type {
  CloudTaskDescriptor,
  CloudTaskTriggerDescriptor,
  TaskSourceKind,
} from '@/sdk/domain/ports/out/cloud-descriptor-runner';
import { readApiPermissions } from './read-api-permissions';
import { readTaskRuntime } from './read-task-runtime';

export interface ReadTaskDescriptorOptions {
  /** The absolute path of the task file; its stem is the task's name. */
  readonly filePath: string;
  /**
   * The task's name when it is not the file's stem: a preset API is the task
   * `<preset>-<key>`, read from the preset file.
   */
  readonly name?: string;
  /** The directory the file was read from, which decides the kind of a class that declares none. */
  readonly sourceKind: TaskSourceKind;
  /**
   * The project's user pools, with the default resolved, that an `api`
   * task's `auth` is read against; `null` when the pools could not be
   * resolved, which reads every API as public (the push refuses that
   * descriptor for its pool failures anyway).
   */
  readonly authPools: ReadApiAuthParams['pools'] | null;
  /**
   * The instant the schedule rules are read at: a `once` schedule must lie
   * at least five minutes ahead of it. The real clock when omitted; a test
   * names its own.
   */
  readonly now?: () => Date;
}

/** A trigger id: one to thirty lowercase letters, digits or dashes that never start or end with a dash. */
export const TRIGGER_ID_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,28}[a-z0-9])?$/;

/** A task declares at most ten triggers. */
export const MAX_TRIGGERS_PER_TASK = 10;

/** What the push reads of a trigger entry: the brand of a `WaldeTrigger` factory and a string kind. */
interface BrandedTrigger {
  readonly [TRIGGER_BRAND]?: unknown;
  readonly kind?: unknown;
}

function toEnvironmentDeclarer(instance: unknown): EnvironmentDeclarer {
  return instance as EnvironmentDeclarer;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The brand a value carries under a symbol, which a string-keyed record cannot be indexed by. */
function brandOf(value: Record<string, unknown>, brand: symbol): unknown {
  return (value as Record<PropertyKey, unknown>)[brand];
}

/** `a` or `an`, by the kind of trigger the message names. */
function articleOf(kind: 'schedule' | 'event'): string {
  return kind === 'event' ? 'an' : 'a';
}

function describe(value: unknown): string {
  if (value === undefined) {
    return 'nothing';
  }
  if (typeof value === 'string') {
    return `"${value}"`;
  }
  return `${typeof value} ${String(value)}`;
}

/**
 * The kind of the task: the one its class declares, or — for a class that
 * declares none, as a duck-typed handler of the legacy directory does — the
 * kind of the directory it was read from.
 */
function kindOf(instance: unknown, sourceKind: TaskSourceKind): TaskKind {
  const declared = isRecord(instance) ? (instance as { taskKind?: unknown }).taskKind : undefined;
  if (declared === 'api' || declared === 'task') {
    return declared;
  }
  if (sourceKind === 'apis') {
    return 'api';
  }
  if (sourceKind === 'tasks') {
    return 'task';
  }
  throw new Error(`Unknown task source kind: ${String(sourceKind)}`);
}

/** A refusal of a trigger declaration: names the file, and the trigger it is about. */
function triggerRefusal(
  options: ReadTaskDescriptorOptions,
  message: string,
  details: Record<string, unknown>,
): WaldeConfigurationError {
  return new WaldeConfigurationError(`The task file "${options.filePath}" ${message}`, {
    file: options.filePath,
    ...details,
  });
}

/** The id of a `schedule` or `event` trigger: valid, and unique inside its task. */
function readTriggerId(
  entry: Record<string, unknown>,
  kind: 'schedule' | 'event',
  seenIds: Set<string>,
  options: ReadTaskDescriptorOptions,
): string {
  const id = entry.id;
  if (typeof id !== 'string' || !TRIGGER_ID_PATTERN.test(id)) {
    throw triggerRefusal(
      options,
      `declares ${articleOf(kind)} ${kind} trigger with an invalid id ${describe(id)}; an id is 1 to 30 lowercase letters, digits or dashes that never start or end with a dash.`,
      { triggerKind: kind, triggerId: id },
    );
  }
  if (seenIds.has(id)) {
    throw triggerRefusal(
      options,
      `declares the trigger id "${id}" more than once; two triggers of one task never share an id.`,
      { triggerKind: kind, triggerId: id },
    );
  }
  seenIds.add(id);
  return id;
}

/** How far ahead a `once` schedule must lie when it is pushed: the deploy takes a few minutes to create the schedule. */
export const ONCE_SCHEDULE_MIN_LEAD_MS = 5 * 60 * 1000;

/**
 * A `schedule` trigger: its id, a schedule value carrying the schedule
 * brand whose spec passes the rule the platform applies again, and an
 * optional static input the platform copies as it is. The static input
 * must pass the Task's own `inputSchema`, since it is the input every tick
 * delivers; and a `once` schedule must lie at least five minutes ahead,
 * since the platform never recreates a schedule whose instant is past.
 */
function readScheduleTrigger(
  entry: Record<string, unknown>,
  seenIds: Set<string>,
  options: ReadTaskDescriptorOptions,
  instance: unknown,
): CloudTaskTriggerDescriptor {
  const id = readTriggerId(entry, 'schedule', seenIds, options);
  const schedule = entry.schedule;
  if (!isRecord(schedule) || brandOf(schedule, SCHEDULE_BRAND) !== true) {
    throw triggerRefusal(
      options,
      `declares the trigger "${id}" without a schedule built by WaldeSchedule; declare it with WaldeTrigger.schedule("${id}", WaldeSchedule...)`,
      { triggerKind: 'schedule', triggerId: id },
    );
  }
  const validation = validateScheduleSpec(schedule.spec);
  if (!validation.ok) {
    throw triggerRefusal(
      options,
      `declares the trigger "${id}" whose "${validation.field}" ${validation.message}.`,
      { triggerKind: 'schedule', triggerId: id, field: validation.field },
    );
  }
  const spec = validation.spec;
  if (spec.type === 'once') {
    const resolution = resolveLocalTime(spec.local, spec.timeZone);
    if (resolution.kind !== 'instant') {
      throw triggerRefusal(
        options,
        `declares the trigger "${id}", which runs once at the wall time "${spec.local}" that ${resolution.kind === 'non-existent' ? 'does not exist in' : 'occurs twice in'} "${spec.timeZone}"; choose another time.`,
        { triggerKind: 'schedule', triggerId: id },
      );
    }
    const leadMs = Date.parse(spec.instant) - (options.now ?? ((): Date => new Date()))().getTime();
    if (leadMs < ONCE_SCHEDULE_MIN_LEAD_MS) {
      throw triggerRefusal(
        options,
        `declares the trigger "${id}", which runs once at an instant ${leadMs <= 0 ? 'already past' : 'less than five minutes ahead'}; update or remove it.`,
        { triggerKind: 'schedule', triggerId: id, instant: spec.instant },
      );
    }
  }
  const descriptor: CloudTaskTriggerDescriptor = { kind: 'schedule', id, schedule: spec };
  if (schedule.input === undefined) {
    return descriptor;
  }
  if (!isRecord(schedule.input)) {
    throw triggerRefusal(
      options,
      `declares the trigger "${id}" with a static input that is not a JSON object; an input is a plain object.`,
      { triggerKind: 'schedule', triggerId: id },
    );
  }
  readStaticInput(instance, schedule.input, id, options);
  return { ...descriptor, input: { ...schedule.input } };
}

/**
 * Reads the static input of a schedule trigger against the Task's
 * `inputSchema`: it is the input every tick of the schedule delivers, so a
 * value the schema refuses would dead-letter every run. A Task that declares
 * a static input and no schema is refused the same way, because nothing
 * would read the value.
 */
function readStaticInput(instance: unknown, input: Record<string, unknown>, id: string, options: ReadTaskDescriptorOptions): void {
  const inputSchema = isRecord(instance) ? (instance as { inputSchema?: unknown }).inputSchema : undefined;
  if (inputSchema === null || typeof inputSchema !== 'object' || typeof (inputSchema as { safeParse?: unknown }).safeParse !== 'function') {
    throw triggerRefusal(
      options,
      `declares the trigger "${id}" with a static input but declares no input schema to read it; a task declares \`readonly inputSchema\`.`,
      { triggerKind: 'schedule', triggerId: id },
    );
  }
  let parsed: WaldeInputSchemaResult<unknown>;
  try {
    parsed = (inputSchema as WaldeInputSchema<unknown>).safeParse(input);
  } catch (error) {
    throw triggerRefusal(
      options,
      `declares the trigger "${id}" whose static input fails the task's input schema: ${error instanceof Error ? error.message : String(error)}`,
      { triggerKind: 'schedule', triggerId: id },
    );
  }
  if (parsed.success !== true) {
    throw triggerRefusal(
      options,
      `declares the trigger "${id}" whose static input fails the task's input schema: Invalid input: ${formatIssueList(parsed.error?.issues ?? [])}`,
      { triggerKind: 'schedule', triggerId: id },
    );
  }
}

/**
 * An `event` trigger: its id and a definition carrying the event brand,
 * whose name is well formed, reserved to nobody, and subscribed to by no
 * sibling trigger of the task, because the runtime routes an event to a
 * trigger by its name.
 */
function readEventTrigger(
  entry: Record<string, unknown>,
  seenIds: Set<string>,
  eventNames: Map<string, string>,
  options: ReadTaskDescriptorOptions,
): CloudTaskTriggerDescriptor {
  const id = readTriggerId(entry, 'event', seenIds, options);
  const definition = entry.event;
  if (!isRecord(definition) || brandOf(definition, EVENT_BRAND) !== true) {
    throw triggerRefusal(
      options,
      `declares the trigger "${id}" without an event built by WaldeEvent; declare it with WaldeTrigger.event("${id}", WaldeEvent.define({...}))`,
      { triggerKind: 'event', triggerId: id },
    );
  }
  const name = definition.name;
  if (typeof name !== 'string' || !isWaldeEventName(name)) {
    const reserved = typeof name === 'string' ? reservedOpPrefixOf(name) : undefined;
    throw triggerRefusal(
      options,
      reserved !== undefined
        ? `declares the trigger "${id}" with the reserved event name "${name}"; the prefixes ${RESERVED_OP_PREFIXES.join(' and ')} belong to the platform.`
        : `declares the trigger "${id}" with an invalid event name ${describe(name)}; an event name matches ${EVENT_NAME_PATTERN.source} and is at most ${EVENT_NAME_MAX_LENGTH} characters.`,
      { triggerKind: 'event', triggerId: id, eventName: name },
    );
  }
  const otherTrigger = eventNames.get(name);
  if (otherTrigger !== undefined) {
    throw triggerRefusal(
      options,
      `declares the trigger "${id}" with the event name "${name}", which the trigger "${otherTrigger}" of the same task already subscribes to; the runtime routes an event to a trigger by its name.`,
      { triggerKind: 'event', triggerId: id, eventName: name, otherTriggerId: otherTrigger },
    );
  }
  eventNames.set(name, id);
  return { kind: 'event', id, name };
}

/**
 * The triggers the instance declares, as plain data. Every entry must carry
 * the brand of a `WaldeTrigger` factory: a hand-written `{ kind }` literal
 * is refused, because nothing checks it against the kind's own rules. An
 * `http-api` trigger receives its route name, the task's own name, so a
 * file and its route can never disagree. A `schedule` trigger carries its
 * id and a schedule value; an `event` trigger its id and an event
 * definition; both ids are unique inside the task, and two event triggers
 * never subscribe to one name. A class that declares no `triggers` member
 * at all is a duck-typed API of the legacy directory: it is read as reached
 * over HTTP.
 */
function taskNameOf(options: ReadTaskDescriptorOptions): string {
  return options.name ?? path.parse(options.filePath).name;
}

function triggersOf(
  instance: unknown,
  options: ReadTaskDescriptorOptions,
  kind: TaskKind,
  apiPath: () => DeclaredApiPath,
): CloudTaskTriggerDescriptor[] {
  const httpApiTrigger = (): CloudTaskTriggerDescriptor => ({ kind: 'http-api', routeName: apiPath().path });
  const declared = isRecord(instance) ? instance.triggers : undefined;
  if (declared === undefined) {
    return kind === 'api' ? [httpApiTrigger()] : [];
  }
  if (!Array.isArray(declared)) {
    throw new WaldeConfigurationError(
      `The task file "${options.filePath}" declares a "triggers" member that is not an array; triggers are the descriptors WaldeTrigger.httpApi() returns.`,
      { file: options.filePath },
    );
  }
  if (declared.length > MAX_TRIGGERS_PER_TASK) {
    throw triggerRefusal(
      options,
      `declares ${declared.length} triggers; a task declares at most ${MAX_TRIGGERS_PER_TASK}.`,
      { triggerCount: declared.length },
    );
  }

  const seenIds = new Set<string>();
  const eventNames = new Map<string, string>();
  return declared.map((entry: unknown): CloudTaskTriggerDescriptor => {
    const trigger: BrandedTrigger | null = isRecord(entry) ? (entry as BrandedTrigger) : null;
    if (trigger === null || brandOf(entry as Record<string, unknown>, TRIGGER_BRAND) !== true || typeof trigger.kind !== 'string') {
      throw new WaldeConfigurationError(
        `The task file "${options.filePath}" declares a trigger that no WaldeTrigger factory created; declare triggers with the WaldeTrigger factories, as \`readonly triggers = [WaldeTrigger.httpApi()]\`.`,
        { file: options.filePath },
      );
    }
    if (trigger.kind === 'http-api') {
      return httpApiTrigger();
    }
    if (trigger.kind === 'schedule') {
      return readScheduleTrigger(entry as Record<string, unknown>, seenIds, options, instance);
    }
    if (trigger.kind === 'event') {
      return readEventTrigger(entry as Record<string, unknown>, seenIds, eventNames, options);
    }
    throw triggerRefusal(
      options,
      `declares a trigger of the unknown kind "${trigger.kind}"; a trigger is one of WaldeTrigger.httpApi(), WaldeTrigger.schedule(...) or WaldeTrigger.event(...).`,
      { triggerKind: trigger.kind },
    );
  });
}

/**
 * The normalized `auth` rule of an `api` task, read against the project's
 * pools. A plain task is never reached over HTTP, so it has no caller to
 * authenticate and reads as public.
 */
function authOf(instance: unknown, options: ReadTaskDescriptorOptions, kind: TaskKind) {
  if (kind !== 'api' || options.authPools === null) {
    return PUBLIC_CLOUD_API_AUTH_RULE;
  }
  return readApiAuth({ apiInstance: instance, pools: options.authPools, filePath: options.filePath });
}

/** Refuses `WaldeInput.rawRequest()` on a task that is not a public Cloud API. */
function assertRawRequestAllowed(instance: unknown, options: ReadTaskDescriptorOptions, kind: TaskKind): void {
  if (!declaresRawRequest(instance)) {
    return;
  }
  const refusal = rawRequestRefusal({ instance, kind, auth: authOf(instance, options, kind), file: options.filePath });
  if (refusal !== null) {
    throw new WaldeConfigurationError(refusal, { file: options.filePath });
  }
}

/**
 * Read one task instance as the descriptor carries it: its name from the
 * file, its kind, its triggers, its permissions, its `auth` rule, its
 * environment entries and its runtime. The push's generated descriptor entry calls this for every task
 * file inside the child process, so the push and the run time read the same
 * members through the same code.
 *
 * Throws `WaldeConfigurationError` naming the file when a member breaks a
 * rule of the authoring surface.
 */
export function readTaskDescriptor(instance: unknown, options: ReadTaskDescriptorOptions): CloudTaskDescriptor {
  const kind = kindOf(instance, options.sourceKind);
  assertRawRequestAllowed(instance, options, kind);
  const apiPath = (): DeclaredApiPath => readDeclaredApiPath({ instance, name: taskNameOf(options), file: options.filePath });
  const triggers = triggersOf(instance, options, kind, apiPath);
  // Only an API has a URL: a `path` member of any other task is the developer's own.
  const declaredPath = kind === 'api' && apiPath().declared ? apiPath().path : undefined;

  return Object.freeze({
    name: taskNameOf(options),
    kind,
    triggers: Object.freeze(triggers.map((trigger) => Object.freeze({ ...trigger }))),
    ...(declaredPath !== undefined ? { declaredPath } : {}),
    permissions: Object.freeze(readApiPermissions(isRecord(instance) ? instance : {})),
    auth: authOf(instance, options, kind),
    environment: Object.freeze(
      readApiEnvironmentDeclarations(toEnvironmentDeclarer(instance)).map((declaration) => Object.freeze({ ...declaration })),
    ),
    runtime: readTaskRuntime({
      instance,
      filePath: options.filePath,
      triggerKinds: triggers.map((trigger) => trigger.kind),
    }),
  });
}
