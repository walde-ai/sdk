import { WaldeUserError } from './walde-user-error';

/** Every reason of the platform. */
export const WALDE_RUN_USAGE_ERROR_REASONS = Object.freeze(['invalid-request', 'beyond-horizon', 'run-not-found', 'too-many-meters', 'rate-limited'] as const);

/** Why a read of the usage of runs was refused: the platform's `usage/<reason>` codes without their prefix. */
export type WaldeRunUsageErrorReason = (typeof WALDE_RUN_USAGE_ERROR_REASONS)[number];

/** Whether a string is one of {@link WALDE_RUN_USAGE_ERROR_REASONS}. */
export function isWaldeRunUsageErrorReason(value: string): value is WaldeRunUsageErrorReason {
  return (WALDE_RUN_USAGE_ERROR_REASONS as readonly string[]).includes(value);
}

/**
 * A read of the usage of runs that was refused. After `rate-limited`,
 * `retryAfterSeconds` says when another attempt is worth it. No other
 * refusal goes away by itself.
 *
 * @example
 * ```typescript
 * const used = await this.cloud().usage().run(runId).resolve();
 * if (used.isErr() && used.unwrapErr() instanceof WaldeRunUsageError) {
 *   console.log(used.unwrapErr().reason); // 'run-not-found'
 * }
 * ```
 */
export class WaldeRunUsageError extends WaldeUserError {
  /** 0 when waiting does not help. */
  readonly retryAfterSeconds: number;

  constructor(public readonly reason: WaldeRunUsageErrorReason, message: string, details?: Record<string, unknown>) {
    super(message, { ...(details ?? {}), reason });
    this.name = 'WaldeRunUsageError';
    this.retryAfterSeconds = typeof details?.retryAfterSeconds === 'number' ? details.retryAfterSeconds : 0;
  }
}
