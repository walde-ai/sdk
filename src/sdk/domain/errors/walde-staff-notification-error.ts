import { WaldeUserError } from './walde-user-error';

/** Every reason, in the order of the platform's checks. */
export const WALDE_STAFF_NOTIFICATION_ERROR_REASONS = Object.freeze(['invalid-notification', 'case-not-found', 'limit-reached', 'rate-limited'] as const);

/** Why a notification to Walde's staff was refused: the platform's `staff/<reason>` codes without their prefix. */
export type WaldeStaffNotificationErrorReason = (typeof WALDE_STAFF_NOTIFICATION_ERROR_REASONS)[number];

/** Whether a string is one of {@link WALDE_STAFF_NOTIFICATION_ERROR_REASONS}. */
export function isWaldeStaffNotificationErrorReason(value: string): value is WaldeStaffNotificationErrorReason {
  return (WALDE_STAFF_NOTIFICATION_ERROR_REASONS as readonly string[]).includes(value);
}

/**
 * A notification to Walde's staff that was refused. Nobody was told. After
 * `limit-reached` and `rate-limited`, `retryAfterSeconds` says when another
 * attempt is worth it.
 *
 * @example
 * ```typescript
 * const sent = await this.cloud().waldeStaff().notify({ title, body }).resolve();
 * if (sent.isErr() && sent.unwrapErr() instanceof WaldeStaffNotificationError) {
 *   console.log(sent.unwrapErr().reason); // 'limit-reached'
 * }
 * ```
 */
export class WaldeStaffNotificationError extends WaldeUserError {
  /** 0 when waiting does not help. */
  readonly retryAfterSeconds: number;

  constructor(public readonly reason: WaldeStaffNotificationErrorReason, message: string, details?: Record<string, unknown>) {
    super(message, { ...(details ?? {}), reason });
    this.name = 'WaldeStaffNotificationError';
    this.retryAfterSeconds = typeof details?.retryAfterSeconds === 'number' ? details.retryAfterSeconds : 0;
  }
}
