import {
  DEDICATED_RUNTIME_DEFAULTS,
  isDedicatedRuntimeMemoryMb,
  isDedicatedRuntimeTimeoutSeconds,
  DEDICATED_RUNTIME_LIMITS,
} from '@/sdk/domain/entities/dedicated-runtime-rule';
import { readContainerPoolRuntime } from '@/sdk/domain/entities/container-pool-runtime-reader';
import { readJobRuntime } from '@/sdk/domain/entities/job-runtime-reader';
import { RESOURCE_NAME_PATTERN } from '@/sdk/domain/entities/resource-names';
import { RUNTIME_BRAND } from '@/sdk/domain/entities/task-runtime-declaration';
import { parseWaldeDuration } from '@/sdk/domain/entities/walde-duration';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import type { CloudTaskRuntimeDescriptor } from '@/sdk/domain/ports/out/cloud-descriptor-runner';

export interface ReadTaskRuntimeInput {
  /** The task, constructed; a class of the legacy directory may extend nothing. */
  readonly instance: unknown;
  /** The file a refusal names. */
  readonly filePath: string;
  /** The kinds of the triggers the task declares: `http-api` bounds its timeout, a queued one refuses a shared runtime, and `http-api` refuses a container. */
  readonly triggerKinds: readonly string[];
}

function isObject(value: unknown): value is Record<PropertyKey, unknown> {
  return typeof value === 'object' && value !== null;
}

function shown(value: unknown): string {
  return typeof value === 'string' ? `"${value}"` : String(value);
}

/**
 * The runtime a task declares, complete: the options it leaves out take
 * their defaults here, so the manifest states the settings the author gets
 * and the platform decides nothing. A task without the member runs in a
 * `dedicated` runtime with every default.
 *
 * Throws `WaldeConfigurationError` naming the file for a value no
 * `WaldeRuntime` factory created, for an option outside the rule, for a
 * shared runtime without a valid name, for one on a task a schedule or
 * an event starts, and for a Cloud API in a container. Whether two tasks agree
 * on a runtime they name takes all of them, so `planSharedLambdas` and
 * `planContainerPools` check it.
 */
export function readTaskRuntime(input: ReadTaskRuntimeInput): CloudTaskRuntimeDescriptor {
  const refusal = (message: string): WaldeConfigurationError =>
    new WaldeConfigurationError(`The task file "${input.filePath}" ${message}`, { file: input.filePath });

  const declared = isObject(input.instance) ? input.instance.runtime : undefined;
  if (declared === undefined) {
    return Object.freeze({ kind: 'dedicated', ...DEDICATED_RUNTIME_DEFAULTS });
  }
  if (!isObject(declared) || declared[RUNTIME_BRAND] !== true || !isRuntimeKind(declared.kind)) {
    throw refusal(
      'declares a "runtime" that no WaldeRuntime factory created; declare it as `readonly runtime = WaldeRuntime.dedicated({ memory: 1024, timeout: \'5m\' })`.',
    );
  }

  const { kind } = declared;
  if (kind === 'dedicated') {
    return Object.freeze({ kind, ...readSettings(declared.options, kind, input, refusal) });
  }
  if (kind === 'job') {
    return readJobRuntime({ declaredOptions: declared.options, triggerKinds: input.triggerKinds, refusal });
  }
  const { name } = declared;
  if (typeof name !== 'string' || !RESOURCE_NAME_PATTERN.test(name)) {
    throw refusal(
      `declares a runtime named ${typeof name === 'string' ? `"${name}"` : String(name)}; a runtime name is 1 to 60 lowercase letters, digits or dashes that never start or end with a dash.`,
    );
  }
  if (kind === 'container-pool') {
    return readContainerPoolRuntime({ name, declaredOptions: declared.options, triggerKinds: input.triggerKinds, refusal });
  }
  const queuedKind = input.triggerKinds.find((triggerKind) => triggerKind === 'schedule' || triggerKind === 'event');
  if (queuedKind !== undefined) {
    throw refusal(
      `declares the ${kind} runtime "${name}" and a ${queuedKind} trigger; a task started by a schedule or an event cannot share a Lambda. Use WaldeRuntime.dedicated(), or move the shared work to a task of its own.`,
    );
  }
  return Object.freeze({ kind, name, ...readSettings(declared.options, kind, input, refusal) });
}

type RuntimeKind = CloudTaskRuntimeDescriptor['kind'];

type LambdaRuntimeKind = Exclude<RuntimeKind, 'job' | 'container-pool'>;

const RUNTIME_KINDS: readonly unknown[] = ['dedicated', 'grouped', 'pooled', 'job', 'container-pool'] satisfies RuntimeKind[];

function isRuntimeKind(value: unknown): value is RuntimeKind {
  return RUNTIME_KINDS.includes(value);
}

/** The memory and the timeout of a Lambda of any kind: the options given, the defaults for the others. */
function readSettings(
  declaredOptions: unknown,
  kind: LambdaRuntimeKind,
  input: ReadTaskRuntimeInput,
  refusal: (message: string) => WaldeConfigurationError,
): { memoryMb: number; timeoutSeconds: number } {
  const options = isObject(declaredOptions) ? declaredOptions : {};
  const memoryMb = options.memory === undefined ? DEDICATED_RUNTIME_DEFAULTS.memoryMb : options.memory;
  if (!isDedicatedRuntimeMemoryMb(memoryMb)) {
    throw refusal(
      `declares a runtime with memory ${shown(memoryMb)}; memory is a whole number of megabytes from ${DEDICATED_RUNTIME_LIMITS.minMemoryMb} to ${DEDICATED_RUNTIME_LIMITS.maxMemoryMb}.`,
    );
  }

  const timeout = options.timeout;
  if (timeout === undefined) {
    return { memoryMb, timeoutSeconds: DEDICATED_RUNTIME_DEFAULTS.timeoutSeconds };
  }
  const timeoutSeconds = parseWaldeDuration(timeout);
  if (timeoutSeconds === null) {
    throw refusal(
      `declares a runtime with timeout ${shown(timeout)}; a timeout is a whole number followed by s, m, h or d, such as '45s' or '10m'.`,
    );
  }
  if (!isDedicatedRuntimeTimeoutSeconds(timeoutSeconds)) {
    throw refusal(`declares a runtime with timeout ${shown(timeout)}; a ${kind} runtime runs for 1 second to 15 minutes.`);
  }
  if (input.triggerKinds.includes('http-api') && timeoutSeconds > DEDICATED_RUNTIME_LIMITS.maxHttpApiTimeoutSeconds) {
    throw refusal(
      `declares a runtime with timeout ${shown(timeout)}, but a task reached over HTTP answers within 30 seconds; shorten the timeout, or move the long work to a task started by an event.`,
    );
  }
  return { memoryMb, timeoutSeconds };
}
