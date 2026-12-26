/** The timeout that a workflow gives one attempt of a step. */
export interface StepTimeout {
  readonly seconds: number;
  /** In epoch milliseconds: the time counts from the moment the task received the attempt. */
  readonly endsAt: number;
}

export function stepTimeoutFrom({ seconds, receivedAt }: { readonly seconds: number; readonly receivedAt: number }): StepTimeout {
  return { seconds, endsAt: receivedAt + seconds * 1_000 };
}

/** What the attempt and its case say of a step that was too slow. */
export function stepTimeoutMessage({ seconds }: Pick<StepTimeout, 'seconds'>): string {
  return `The step did not finish within its timeout of ${seconds} seconds.`;
}

/** A handler that did not end within its timeout, nor in the seconds after it. */
export class StepTimeoutError extends Error {
  constructor(timeout: Pick<StepTimeout, 'seconds'>) {
    super(stepTimeoutMessage(timeout));
    this.name = 'StepTimeoutError';
  }
}
