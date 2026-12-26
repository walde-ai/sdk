import type { WaldeDuration } from '../walde-duration';

/** The brand of a value `Retry` built, a registered symbol: any copy of the SDK recognizes it. */
export const RETRY_BRAND: unique symbol = Symbol.for('walde.workflow.retry');

/** What a `Retry` says. The push checks the values, so they can be wrong here. */
export type RetryPolicy =
  | { readonly kind: 'none' }
  | { readonly kind: 'exponential'; readonly retries: number; readonly firstDelay: WaldeDuration };

/**
 * How often a workflow tries a step again whose attempt failed or took too
 * long. A handler that ran may have changed something outside of Walde, so a
 * step without a policy is not tried again then. `this.context.event.id` is
 * the same in every attempt and lets a handler recognize work it has done.
 * An attempt that could not start is repeated under every policy.
 */
export class Retry {
  readonly [RETRY_BRAND] = true as const;

  private constructor(readonly policy: RetryPolicy) {
    Object.freeze(policy);
    Object.freeze(this);
  }

  /** No further attempt once the handler has run, which is also what a step without `.retry(...)` has. */
  static none(): Retry {
    return new Retry({ kind: 'none' });
  }

  /**
   * Up to `retries` further attempts after the first, 1 to 10. The first one
   * waits for `firstDelay`, `'1s'` to `'15m'`, and each later one for twice
   * as long as the one before it, but never longer than 15 minutes. Walde
   * adds up to a fifth to each delay, so that runs that failed together do
   * not come back together.
   */
  static exponential(retries: number, firstDelay: WaldeDuration): Retry {
    return new Retry({ kind: 'exponential', retries, firstDelay });
  }
}

/** Whether a value was built by `Retry`, of this copy of the SDK or of another. */
export function isRetry(value: unknown): value is Retry {
  return typeof value === 'object' && value !== null
    && (value as Record<symbol, unknown>)[RETRY_BRAND] === true;
}
