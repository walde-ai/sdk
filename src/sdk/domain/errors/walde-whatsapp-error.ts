import { WaldeUserError } from './walde-user-error';

/** Every reason, in the order of the spec's list. */
export const WALDE_WHATSAPP_ERROR_REASONS = Object.freeze([
  'not-configured',
  'code-expired',
  'number-not-yours',
  'number-taken',
  'pin-required',
  'registration-limit',
  'number-in-use',
  'identifier-taken',
  'identifier-invalid',
  'number-not-active',
  'number-suspended',
  'meta-unavailable',
  // From here on, answered to the code of a task alone.
  'no-number',
  'window-closed',
  'customer-unknown',
  'customer-unreachable',
  'template-not-approved',
  'rate-limited',
  'invalid-message',
  'media-expired',
  'payment-missing',
  'not-on-whatsapp',
  'rejected-by-meta',
] as const);

/** Why a request on WhatsApp numbers was refused: the platform's `whatsapp/<reason>` codes without their prefix. */
export type WaldeWhatsAppErrorReason = (typeof WALDE_WHATSAPP_ERROR_REASONS)[number];

/** Whether a string is one of {@link WALDE_WHATSAPP_ERROR_REASONS}. */
export function isWaldeWhatsAppErrorReason(value: string): value is WaldeWhatsAppErrorReason {
  return (WALDE_WHATSAPP_ERROR_REASONS as readonly string[]).includes(value);
}

/**
 * A request on WhatsApp numbers that the platform or Meta refused: the
 * administration of the tenant's numbers, or a call of `this.cloud().whatsapp()`.
 * `reason` names the rule; the message is the sentence the platform wrote
 * after the code. After `rate-limited`, `retryAfterSeconds` says when another
 * attempt is worth it.
 *
 * @example
 * ```typescript
 * const used = await admin.project({ id }).stage({ name: 'dev' }).whatsapp().use({ numberId, identifier: 'default', move: false }).resolve();
 * if (used.isErr() && used.unwrapErr() instanceof WaldeWhatsAppError) {
 *   console.log(used.unwrapErr().reason); // 'number-in-use'
 * }
 * ```
 */
export class WaldeWhatsAppError extends WaldeUserError {
  /** 0 when waiting does not help. */
  readonly retryAfterSeconds: number;

  constructor(public readonly reason: WaldeWhatsAppErrorReason, message: string, details?: Record<string, unknown>) {
    super(message, { ...(details ?? {}), reason });
    this.name = 'WaldeWhatsAppError';
    this.retryAfterSeconds = typeof details?.retryAfterSeconds === 'number' ? details.retryAfterSeconds : 0;
  }
}
