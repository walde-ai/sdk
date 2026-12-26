import { StepTimeoutError, type StepTimeout } from '@/sdk/domain/entities/step-timeout';

import { runAt } from './run-at';

/** How long a handler may still end by itself after its signal has fired for the timeout. */
export const STEP_TIMEOUT_SETTLE_SECONDS = 2;

export interface StepTimeoutRun<T> {
  readonly timeout: StepTimeout;
  /** When the host ends the function, in epoch milliseconds, and `Infinity` when nothing limits its time. */
  readonly hostStopsAt: number;
  readonly handler: () => Promise<T>;
  /** Hears of an error that comes after the attempt was given up, when nobody waits for the handler any more. */
  readonly onLateError: (error: unknown) => void;
}

/**
 * Runs the handler of a step that has a timeout. The signal of the run tells
 * the handler when the time is over. JavaScript cannot be stopped from
 * outside, so a handler that goes on all the same is left behind two seconds
 * later, and the attempt ends with a `StepTimeoutError`. When the host ends
 * the function before that, its own limit is the one that counts.
 */
export async function runWithStepTimeout<T>({ timeout, hostStopsAt, handler, onLateError }: StepTimeoutRun<T>): Promise<T> {
  const givesUpAt = timeout.endsAt + STEP_TIMEOUT_SETTLE_SECONDS * 1_000;
  if (hostStopsAt < givesUpAt) {
    return await handler();
  }
  return await new Promise<T>((resolve, reject) => {
    let isLeftBehind = false;
    const running = handler();
    const cancel = runAt(givesUpAt, () => {
      isLeftBehind = true;
      reject(new StepTimeoutError(timeout));
    });
    running.then(
      (value) => {
        cancel();
        resolve(value);
      },
      (error: unknown) => {
        cancel();
        if (isLeftBehind) {
          onLateError(error);
          return;
        }
        reject(error);
      },
    );
  });
}
