import { AsyncResource } from 'node:async_hooks';

import type { TaskHostContext } from '@/sdk/domain/ports/in/task-host-context';

import { runAt } from './run-at';

/** How long before Lambda stops the function the signal fires, so that the handler can still answer. */
const LAMBDA_STOP_MARGIN_MS = 1_000;

export interface RunSignalInput {
  /** When the attempt times out, in epoch milliseconds; null under a trigger without a deadline. */
  readonly deadline: number | null;
  /** What runs the handler; absent when nothing limits its time, as in a test. */
  readonly host: TaskHostContext | undefined;
}

export interface RunSignal {
  readonly signal: AbortSignal;
  /**
   * Begins to watch the time and the host. It is called where the handler is,
   * so that a listener of the signal can read `this.context` as the handler does.
   */
  start(): void;
  /** Whether the signal has fired because the time was over, and not because the host asked the task to stop. */
  hasTimedOut(): boolean;
  /** Removes the timer and the listener. The signal does not fire after it. */
  clear(): void;
}

/**
 * The signal a handler reads as `this.context.signal`. It fires at the
 * deadline or shortly before Lambda stops the function, whichever comes
 * first, with a `TimeoutError`. In a container it also fires with the host's
 * own stop signal and takes its reason.
 */
export function createRunSignal({ deadline, host }: RunSignalInput): RunSignal {
  const controller = new AbortController();
  const stopSignal = host?.stopSignal;
  let cancel: (() => void) | undefined;
  let stop: (() => void) | undefined;

  return {
    signal: controller.signal,
    start: () => {
      if (stopSignal?.aborted === true) {
        controller.abort(stopSignal.reason);
        return;
      }
      // The host fires its signal outside of the run, so the listener keeps the scope of the handler.
      stop = AsyncResource.bind(() => controller.abort(stopSignal?.reason));
      stopSignal?.addEventListener('abort', stop, { once: true });
      const firesAt = Math.min(deadline ?? Infinity, hostLimitOf(host));
      if (firesAt !== Infinity) {
        cancel = runAt(firesAt, () => controller.abort(new DOMException('The run reached its time limit', 'TimeoutError')));
      }
    },
    hasTimedOut: () => controller.signal.aborted && (controller.signal.reason as { readonly name?: unknown } | null | undefined)?.name === 'TimeoutError',
    clear: () => {
      cancel?.();
      if (stop !== undefined) {
        stopSignal?.removeEventListener('abort', stop);
      }
    },
  };
}

/** When the host ends the function, in epoch milliseconds, and `Infinity` when nothing limits its time. */
export function hostStopsAt(host: TaskHostContext | undefined): number {
  return host === undefined ? Infinity : Date.now() + host.getRemainingTimeInMillis();
}

/** When the handler of this host must stop. A container gives it time after the limit; Lambda ends the process there. */
function hostLimitOf(host: TaskHostContext | undefined): number {
  if (host === undefined) {
    return Infinity;
  }
  const remaining = host.getRemainingTimeInMillis();
  // A function with a limit of one second would otherwise begin with a signal that has fired.
  const margin = host.stopSignal === undefined ? Math.min(LAMBDA_STOP_MARGIN_MS, remaining / 2) : 0;
  return Date.now() + remaining - margin;
}
