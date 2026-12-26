import path from 'path';

import { STEP_CONTRACT_VERSION } from '@/sdk/contracts/workflow-step/v1/step-contract-version';
import { type DeclaredTrigger, QueuedTriggerReader, type TriggerProblem, isDeclaredTrigger } from '@/sdk/domain/entities/queued-trigger-reader';
import type { TaskKind } from '@/sdk/domain/entities/task-context';
import { formatIssueList } from '@/sdk/domain/entities/input-issues';
import type { WaldeInputSchema, WaldeInputSchemaResult } from '@/sdk/domain/entities/task-input';
import { outputSchemaOf } from '@/sdk/domain/entities/task-output';
import { type DeclaredApiPath, readDeclaredApiPath } from '@/sdk/domain/entities/cloud-api-custom-path';
import { readApiEnvironmentDeclarations } from '@/sdk/domain/entities/environment';
import type { EnvironmentDeclarer } from '@/sdk/domain/entities/environment';
import {
  PUBLIC_CLOUD_API_AUTH_RULE,
  readApiAuth,
  type ReadApiAuthParams,
} from '@/sdk/domain/entities/cloud-api-auth-rule';
import { declaresRawRequest, rawRequestRefusal } from '@/sdk/domain/entities/raw-request';
import { type WaitingStep, misplacedWaitingStep } from '@/sdk/domain/entities/workflow/misplaced-step';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import type {
  CloudTaskDescriptor,
  CloudTaskTriggerDescriptor,
  TaskSourceKind,
} from '@/sdk/domain/ports/out/cloud-descriptor-runner';
import type { Result } from '@/std';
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
  /** The directory the file was read from, which decides the kind of a class that declares none. For a step that waits for an answer, its own kind. */
  readonly sourceKind: TaskSourceKind | WaitingStep['kind'];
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

/** A task declares at most ten triggers. */
export const MAX_TRIGGERS_PER_TASK = 10;

function toEnvironmentDeclarer(instance: unknown): EnvironmentDeclarer {
  return instance as EnvironmentDeclarer;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The kind of the task: the one its class declares, or — for a class that
 * declares none, as a duck-typed handler of the legacy directory does — the
 * kind of the directory it was read from. A step that waits for an answer is
 * refused outside of its own directory.
 */
function kindOf(instance: unknown, options: ReadTaskDescriptorOptions): TaskKind {
  const { sourceKind } = options;
  if (sourceKind === 'callback' || sourceKind === 'human') {
    return sourceKind;
  }
  const declared = isRecord(instance) ? (instance as { taskKind?: unknown }).taskKind : undefined;
  if (declared === 'callback' || declared === 'human') {
    throw misplacedWaitingStep(options.filePath, { kind: declared, name: taskNameOf(options) });
  }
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

/** The answer of the rules that tasks and workflows share, with a problem as the refusal of the file. */
function allowed<T>(reading: Result<T, TriggerProblem>, options: ReadTaskDescriptorOptions): T {
  if (reading.isErr()) {
    throw triggerRefusal(options, reading.error.problem, reading.error.details);
  }
  return reading.value;
}

/**
 * A `schedule` trigger: its id, its schedule, and an optional static input
 * that the platform copies as it is. The static input must pass the Task's
 * own `inputSchema`, since every tick delivers it.
 */
function readScheduleTrigger(
  entry: DeclaredTrigger,
  reader: QueuedTriggerReader,
  options: ReadTaskDescriptorOptions,
  instance: unknown,
): CloudTaskTriggerDescriptor {
  const { id, schedule, input } = allowed(reader.readSchedule(entry), options);
  if (input === null) {
    return { kind: 'schedule', id, schedule };
  }
  readStaticInput(instance, input, id, options);
  return { kind: 'schedule', id, schedule, input: { ...input } };
}

/**
 * Reads the static input of a schedule trigger against the Task's
 * `inputSchema`: it is the input every tick of the schedule delivers, so a
 * value the schema refuses would dead-letter every run. A Task that declares
 * a static input and no schema is refused the same way, because nothing
 * would read the value.
 */
function readStaticInput(instance: unknown, input: Readonly<Record<string, unknown>>, id: string, options: ReadTaskDescriptorOptions): void {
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
 * An `event` trigger: its id and the name of an event that no other trigger
 * of the task subscribes to, because the runtime routes an event to a
 * trigger by its name.
 */
function readEventTrigger(
  entry: DeclaredTrigger,
  reader: QueuedTriggerReader,
  eventNames: Map<string, string>,
  options: ReadTaskDescriptorOptions,
): CloudTaskTriggerDescriptor {
  const { id, event: { name } } = allowed(reader.readEvent(entry), options);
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

  const reader = new QueuedTriggerReader({ owner: 'task', now: options.now ?? ((): Date => new Date()) });
  const eventNames = new Map<string, string>();
  return declared.map((entry: unknown): CloudTaskTriggerDescriptor => {
    if (!isDeclaredTrigger(entry)) {
      throw new WaldeConfigurationError(
        `The task file "${options.filePath}" declares a trigger that no WaldeTrigger factory created; declare triggers with the WaldeTrigger factories, as \`readonly triggers = [WaldeTrigger.httpApi()]\`.`,
        { file: options.filePath },
      );
    }
    if (entry.kind === 'http-api') {
      return httpApiTrigger();
    }
    if (entry.kind === 'schedule') {
      return readScheduleTrigger(entry, reader, options, instance);
    }
    if (entry.kind === 'event') {
      return readEventTrigger(entry, reader, eventNames, options);
    }
    if (entry.kind === 'whatsapp' || entry.kind === 'conversation') {
      throw new WaldeConfigurationError(
        `A ${entry.kind} trigger starts a workflow. The task "${taskNameOf(options)}" cannot declare one.`,
        { file: options.filePath, triggerKind: entry.kind },
      );
    }
    throw triggerRefusal(
      options,
      `declares a trigger of the unknown kind "${entry.kind}"; a trigger is one of WaldeTrigger.httpApi(), WaldeTrigger.schedule(...) or WaldeTrigger.event(...).`,
      { triggerKind: entry.kind },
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
 * environment entries, its runtime, and whether it can run as a step. The push's generated descriptor entry calls this for every task
 * file inside the child process, so the push and the run time read the same
 * members through the same code.
 *
 * Throws `WaldeConfigurationError` naming the file when a member breaks a
 * rule of the authoring surface.
 */
export function readTaskDescriptor(instance: unknown, options: ReadTaskDescriptorOptions): CloudTaskDescriptor {
  const kind = kindOf(instance, options);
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
    stepContract: outputSchemaOf(instance) === null ? null : STEP_CONTRACT_VERSION,
  });
}
