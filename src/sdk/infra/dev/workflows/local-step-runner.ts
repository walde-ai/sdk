import type { WaldeTask } from '@/sdk/domain/entities/task';
import type { TaskKind } from '@/sdk/domain/entities/task-context';
import type { WaldeUserPoolClass } from '@/sdk/domain/entities/user-pool';
import type { TaskHostContext } from '@/sdk/domain/ports/in/task-host-context';
import type { CloudTaskRuntimeDescriptor } from '@/sdk/domain/ports/out/cloud-descriptor-runner';
import type { LocalStepAnswer } from '@/sdk/domain/ports/out/local-engine';
import type { StepInvocationV1 } from '@/sdk/contracts/workflow-step/v1/step-invocation-v1';
import type { StepResultV1 } from '@/sdk/contracts/workflow-step/v1/step-result-v1';
import { createTaskHandler } from '@/sdk/infra/lambda/walde-task-handler';
import type { RuntimeTaskInstance } from '@/sdk/infra/runtime/task-runtime';
import { isDebuggerAttached } from '@/sdk/infra/dev/run-with-task-timeout';

/** A task or a waiting step that a workflow can place, from the files of the project. */
export interface LocalStepTask {
  readonly taskConstructor: new () => RuntimeTaskInstance;
  readonly defaultTaskKind: TaskKind;
  readonly runtime: Pick<CloudTaskRuntimeDescriptor, 'kind' | 'timeoutSeconds'>;
}

export interface LocalStepRunnerParams {
  readonly userPools: readonly WaldeUserPoolClass[];
  readonly debuggerAttached?: () => boolean;
}

export interface LocalStepRun {
  readonly task: LocalStepTask;
  readonly invocation: StepInvocationV1;
  /** Fires when the run is cancelled or the server stops. */
  readonly signal: AbortSignal;
}

/** A Lambda warns the handler this long before it stops it, and a container this long after its limit is stopped. */
const FUNCTION_WARNING_MS = 1_000;
const CONTAINER_GRACE_MS = 30_000;

/**
 * Calls the handler of a step through the runtime that a deployed function
 * runs, in this process. The time limit of the task's runtime applies: its
 * `signal` fires when the time is up, and a handler that goes on is given up,
 * though nothing can stop its code. Under a debugger no limit applies.
 */
export class LocalStepRunner {
  constructor(private readonly params: LocalStepRunnerParams) {}

  async run({ task, invocation, signal }: LocalStepRun): Promise<LocalStepAnswer> {
    const { taskConstructor, defaultTaskKind, runtime } = task;
    const isPaused = (this.params.debuggerAttached ?? isDebuggerAttached)();
    const { name } = invocation.task;
    try {
      const handler = createTaskHandler(new taskConstructor() as WaldeTask<unknown, unknown, never>, { taskName: name, defaultTaskKind, userPools: this.params.userPools });
      const limitMs = isPaused ? Infinity : runtime.timeoutSeconds * 1_000;
      const isFunction = runtime.kind !== 'job' && runtime.kind !== 'container-pool';
      const answered = handler
        .handle(isPaused ? { ...invocation, timeoutSeconds: null } : invocation, hostOf({ name, signal, warnsAfterMs: isFunction ? limitMs - Math.min(FUNCTION_WARNING_MS, limitMs / 2) : limitMs }))
        .then((result): LocalStepAnswer => ({ kind: 'answered', result: isFunction ? asOfFunction(result as StepResultV1) : result }));
      return await withinLimit(answered, { limitMs: isFunction ? limitMs : limitMs + CONTAINER_GRACE_MS, timeoutSeconds: runtime.timeoutSeconds });
    } catch (error) {
      return { kind: 'crashed', message: error instanceof Error ? error.message : String(error) };
    }
  }
}

function hostOf({ name, signal, warnsAfterMs }: { readonly name: string; readonly signal: AbortSignal; readonly warnsAfterMs: number }): TaskHostContext {
  const stopsAt = Date.now() + warnsAfterMs;
  return Object.freeze({
    functionName: name,
    awsRequestId: 'local',
    logGroupName: null,
    logStreamName: null,
    getRemainingTimeInMillis: () => Math.max(0, stopsAt - Date.now()),
    stopSignal: signal,
  });
}

/** The runtime takes a host with a stop signal for a container. Here every handler has one, so a function says what it is. */
function asOfFunction(result: StepResultV1): StepResultV1 {
  return { ...result, runtime: { ...result.runtime, kind: 'lambda' } };
}

async function withinLimit(answered: Promise<LocalStepAnswer>, { limitMs, timeoutSeconds }: { readonly limitMs: number; readonly timeoutSeconds: number }): Promise<LocalStepAnswer> {
  if (limitMs === Infinity) {
    return await answered;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const givenUp = new Promise<LocalStepAnswer>((resolve) => {
    timer = setTimeout(() => resolve({ kind: 'timed-out', timeoutSeconds }), limitMs);
  });
  try {
    return await Promise.race([answered, givenUp]);
  } finally {
    clearTimeout(timer);
  }
}
