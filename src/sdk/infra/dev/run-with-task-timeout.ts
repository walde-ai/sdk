import { url as inspectorUrl } from 'inspector';

import type { TaskHostContext } from '@/sdk/domain/ports/in/task-host-context';
import type { RuntimeTaskInstance } from '@/sdk/infra/runtime/task-runtime';

/** A local run that reached the timeout of its task's runtime. */
export class TaskTimeoutError extends Error {
  constructor(timeoutSeconds: number) {
    super(`Task timed out after ${describeSeconds(timeoutSeconds)}; the handler may still be running`);
    this.name = 'TaskTimeoutError';
  }
}

function describeSeconds(seconds: number): string {
  const [count, unit] = seconds % 60 === 0 ? [seconds / 60, 'minute'] : [seconds, 'second'];
  return `${count} ${unit}${count === 1 ? '' : 's'}`;
}

/** Whether a debugger can be attached to this process: a breakpoint then stops the handler, and no deadline applies. */
export function isDebuggerAttached(): boolean {
  return inspectorUrl() !== undefined;
}

export interface RunWithTaskTimeoutInput<T> {
  readonly run: () => Promise<T>;
  readonly timeoutSeconds: number;
  /** Whether a debugger is attached; the process's own inspector when omitted. */
  readonly debuggerAttached?: () => boolean;
}

/**
 * Runs a handler as a deployed Lambda bounds it: at the timeout it stops
 * waiting and rejects with a `TaskTimeoutError`. JavaScript cannot stop the
 * handler from outside, so its work may go on, and what it later answers or
 * throws is ignored.
 */
export async function runWithTaskTimeout<T>(input: RunWithTaskTimeoutInput<T>): Promise<T> {
  if ((input.debuggerAttached ?? isDebuggerAttached)()) {
    return await input.run();
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new TaskTimeoutError(input.timeoutSeconds)), input.timeoutSeconds * 1000);
  });
  try {
    return await Promise.race([input.run(), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Bounds the handler of one local task instance, which serves one run: the
 * runtime then reads the deadline as a failure of the handler, whatever
 * transport carried the invocation. `onTimeout` tells a transport that
 * answers a timeout differently from another failure.
 */
export function withTaskTimeout<TInstance extends RuntimeTaskInstance>(
  instance: TInstance,
  input: { readonly timeoutSeconds: number; readonly onTimeout?: () => void; readonly debuggerAttached?: () => boolean },
): TInstance {
  const handler = (instance as { handler?: unknown }).handler;
  if (typeof handler !== 'function') {
    // A class without a handler is the runtime's to report.
    return instance;
  }
  Object.defineProperty(instance, 'handler', {
    configurable: true,
    writable: true,
    value: async (taskInput: unknown): Promise<unknown> => {
      try {
        return await runWithTaskTimeout({
          run: async () => await handler.call(instance, taskInput),
          timeoutSeconds: input.timeoutSeconds,
          debuggerAttached: input.debuggerAttached,
        });
      } catch (error) {
        if (error instanceof TaskTimeoutError) {
          input.onTimeout?.();
        }
        throw error;
      }
    },
  });
  return instance;
}

/**
 * What a local run gives the runtime in place of Lambda's context, so that
 * `this.context.signal` fires as it does in a deployed task. With a debugger
 * attached no time limit applies, and there is none to give.
 */
export function localTaskHost(input: {
  readonly taskName: string;
  readonly timeoutSeconds: number;
  readonly debuggerAttached?: () => boolean;
}): TaskHostContext | undefined {
  if ((input.debuggerAttached ?? isDebuggerAttached)()) {
    return undefined;
  }
  const stopsAt = Date.now() + input.timeoutSeconds * 1000;
  return Object.freeze({
    functionName: input.taskName,
    awsRequestId: 'local',
    logGroupName: null,
    logStreamName: null,
    getRemainingTimeInMillis: () => Math.max(0, stopsAt - Date.now()),
  });
}
