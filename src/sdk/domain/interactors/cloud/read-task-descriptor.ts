import path from 'path';

import { TRIGGER_BRAND, reservedHttpApiRouteReason } from '@/sdk/domain/entities/task-trigger';
import type { TaskKind } from '@/sdk/domain/entities/task-context';
import type {
  CloudTaskDescriptor,
  CloudTaskTriggerDescriptor,
  TaskSourceKind,
} from '@/sdk/domain/ports/out/cloud-descriptor-runner';
import { readApiEnvironmentDeclarations } from '@/sdk/domain/entities/environment';
import type { EnvironmentDeclarer } from '@/sdk/domain/entities/environment';
import {
  PUBLIC_CLOUD_API_AUTH_RULE,
  readApiAuth,
  type ReadApiAuthParams,
} from '@/sdk/domain/entities/cloud-api-auth-rule';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import { readApiPermissions } from './read-api-permissions';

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
}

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

/**
 * The triggers the instance declares, as plain data. Every entry must carry
 * the brand of a `WaldeTrigger` factory: a hand-written `{ kind }` literal
 * is refused, because nothing checks it against the kind's own rules. An
 * `http-api` trigger receives its route name, the task's own name, so a
 * file and its route can never disagree. A class that declares no
 * `triggers` member at all is a duck-typed API of the legacy directory: it
 * is read as reached over HTTP.
 */
function taskNameOf(options: ReadTaskDescriptorOptions): string {
  return options.name ?? path.parse(options.filePath).name;
}

function triggersOf(instance: unknown, options: ReadTaskDescriptorOptions, kind: TaskKind): CloudTaskTriggerDescriptor[] {
  const name = taskNameOf(options);
  const httpApiTrigger = (): CloudTaskTriggerDescriptor => {
    const reservedReason = reservedHttpApiRouteReason(name);
    if (reservedReason !== null) {
      throw new WaldeConfigurationError(
        `The task file "${options.filePath}" is reached over HTTP, but ${reservedReason}`,
        { file: options.filePath, routeName: name },
      );
    }
    return { kind: 'http-api', routeName: name };
  };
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

  return declared.map((entry: unknown): CloudTaskTriggerDescriptor => {
    const trigger: BrandedTrigger | null = isRecord(entry) ? (entry as BrandedTrigger) : null;
    if (trigger === null || trigger[TRIGGER_BRAND] !== true || typeof trigger.kind !== 'string') {
      throw new WaldeConfigurationError(
        `The task file "${options.filePath}" declares a trigger that no WaldeTrigger factory created; declare triggers with the WaldeTrigger factories, as \`readonly triggers = [WaldeTrigger.httpApi()]\`.`,
        { file: options.filePath },
      );
    }
    if (trigger.kind === 'http-api') {
      return httpApiTrigger();
    }
    return { kind: trigger.kind };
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

/**
 * Read one task instance as the descriptor carries it: its name from the
 * file, its kind, its triggers, its permissions, its `auth` rule and its
 * environment entries. The push's generated descriptor entry calls this for every task
 * file inside the child process, so the push and the run time read the same
 * members through the same code.
 *
 * Throws `WaldeConfigurationError` naming the file when a member breaks a
 * rule of the authoring surface.
 */
export function readTaskDescriptor(instance: unknown, options: ReadTaskDescriptorOptions): CloudTaskDescriptor {
  const kind = kindOf(instance, options.sourceKind);

  return Object.freeze({
    name: taskNameOf(options),
    kind,
    triggers: Object.freeze(triggersOf(instance, options, kind).map((trigger) => Object.freeze({ ...trigger }))),
    permissions: Object.freeze(readApiPermissions(isRecord(instance) ? instance : {})),
    auth: authOf(instance, options, kind),
    environment: Object.freeze(
      readApiEnvironmentDeclarations(toEnvironmentDeclarer(instance)).map((declaration) => Object.freeze({ ...declaration })),
    ),
  });
}
