import type {
  BillingPaymentMethodChoice,
  BillingQuoteKind,
} from '@/sdk/domain/entities/billing';
import { WaldeValidationError } from '@/sdk/domain/errors';
import { mintUlid } from '@/sdk/infra/ulid';

/** The largest `limit` the invoice list accepts. */
export const BILLING_INVOICES_MAX_LIMIT = 50;

/** A ULID: 26 Crockford base32 characters, the first at most `7` so the 48-bit time fits. */
export const BILLING_REQUEST_ID_PATTERN = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/i;

const QUOTE_KINDS: readonly BillingQuoteKind[] = ['subscribe', 'change', 'credits'];

/** A credit quantity: a positive integer, else `WaldeValidationError`. */
export function validateBillingQuantity(quantity: unknown): number {
  if (typeof quantity !== 'number' || !Number.isInteger(quantity) || quantity < 1) {
    throw new WaldeValidationError('quantity must be a positive integer.', { quantity });
  }
  return quantity;
}

/** A plan quote's quantity: zero or more, else `WaldeValidationError`. */
export function validatePlanQuantity(quantity: unknown): number {
  if (typeof quantity !== 'number' || !Number.isInteger(quantity) || quantity < 0) {
    throw new WaldeValidationError('quantity must be an integer of zero or more.', { quantity });
  }
  return quantity;
}

/** A quote's kind, else `WaldeValidationError`. */
export function validateQuoteKind(kind: unknown): BillingQuoteKind {
  if (typeof kind !== 'string' || !(QUOTE_KINDS as readonly string[]).includes(kind)) {
    throw new WaldeValidationError(`kind must be one of ${QUOTE_KINDS.join(', ')}.`, { kind });
  }
  return kind as BillingQuoteKind;
}

/** A request id: a ULID, else `WaldeValidationError`. */
export function validateBillingRequestId(requestId: unknown): string {
  if (typeof requestId !== 'string' || !BILLING_REQUEST_ID_PATTERN.test(requestId)) {
    throw new WaldeValidationError('requestId must be a ULID.', { requestId });
  }
  return requestId;
}

/** An invoice list `limit`: an integer from 1 to 50, else `WaldeValidationError`. */
export function validateBillingLimit(limit: unknown): number {
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > BILLING_INVOICES_MAX_LIMIT) {
    throw new WaldeValidationError(`limit must be an integer from 1 to ${BILLING_INVOICES_MAX_LIMIT}.`, { limit });
  }
  return limit;
}

/** An amount in euro cents: an integer of zero or more, else `WaldeValidationError`. */
export function validateEurcent(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new WaldeValidationError(`${field} must be an integer of zero or more.`, { [field]: value });
  }
  return value;
}

/** A string parameter, empty or not, else `WaldeValidationError`. */
export function validateBillingString(value: unknown, field: string): string {
  if (typeof value !== 'string') {
    throw new WaldeValidationError(`${field} must be a string.`, { [field]: value });
  }
  return value;
}

/** A non-empty string parameter, else `WaldeValidationError`. */
export function requireBillingText(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new WaldeValidationError(`${field} is required.`, { [field]: value });
  }
  return value;
}

/** The card a charge pays with: `{ kind: 'saved' }` or `{ kind: 'new', paymentMethodId }`, else `WaldeValidationError`. */
export function validatePaymentMethodChoice(choice: unknown): BillingPaymentMethodChoice {
  const value = choice as { kind?: unknown; paymentMethodId?: unknown } | null | undefined;
  if (value?.kind === 'saved') {
    return { kind: 'saved' };
  }
  if (value?.kind === 'new') {
    return { kind: 'new', paymentMethodId: requireBillingText(value.paymentMethodId, 'paymentMethod.paymentMethodId') };
  }
  throw new WaldeValidationError("paymentMethod must be { kind: 'saved' } or { kind: 'new', paymentMethodId }.", { paymentMethod: choice });
}

/**
 * Mints the `requestId` of a charge, a ULID. A caller mints one per dialog or
 * command and sends it with every retry of the same charge, so a repeated
 * call charges once.
 */
export function mintBillingRequestId(now: () => number = Date.now): string {
  return mintUlid(now);
}
