/** Why Walde answered a request in the place of Stripe: the member `code` of the error that Stripe's client throws. */
export type WaldeStripeCode =
  | 'walde_no_account'
  | 'walde_not_active'
  | 'walde_not_granted'
  | 'walde_not_supported'
  | 'walde_card_data'
  | 'walde_rate_limited'
  | 'walde_no_answer'
  | 'walde_not_identified';

/** An answer of Stripe, or one of Walde in the same shape. */
export interface StripeAnswer {
  readonly status: number;
  /** By their names in lower case. */
  readonly headers: Readonly<Record<string, string>>;
  /** JSON. */
  readonly body: string;
}

/** Why Walde did not pass a request on, or does not know what came of it. */
export interface StripeRefusal {
  readonly code: WaldeStripeCode;
  readonly message: string;
}

interface RefusalShape {
  /** The status and the type make Stripe's client throw the error that fits. */
  readonly status: number;
  readonly type: string;
  /** Whether Stripe's client may send the same request again by itself. */
  readonly isWorthRepeating: boolean;
}

const SHAPE_OF_CODE: Readonly<Record<WaldeStripeCode, RefusalShape>> = {
  walde_no_account: { status: 400, type: 'invalid_request_error', isWorthRepeating: false },
  walde_not_active: { status: 400, type: 'invalid_request_error', isWorthRepeating: false },
  walde_not_supported: { status: 400, type: 'invalid_request_error', isWorthRepeating: false },
  walde_card_data: { status: 400, type: 'invalid_request_error', isWorthRepeating: false },
  walde_not_identified: { status: 401, type: 'authentication_error', isWorthRepeating: false },
  walde_not_granted: { status: 403, type: 'invalid_request_error', isWorthRepeating: false },
  walde_rate_limited: { status: 429, type: 'invalid_request_error', isWorthRepeating: true },
  walde_no_answer: { status: 504, type: 'api_error', isWorthRepeating: true },
};

/** What Stripe's client obeys before its own rules on repeating a request. */
const SHOULD_RETRY = 'stripe-should-retry';

export function isWaldeStripeCode(value: unknown): value is WaldeStripeCode {
  return typeof value === 'string' && Object.hasOwn(SHAPE_OF_CODE, value);
}

/** A refusal as Stripe would write it, so that its client throws one of its own errors. */
export function stripeAnswerOfRefusal({ code, message }: StripeRefusal): StripeAnswer {
  const { status, type, isWorthRepeating } = SHAPE_OF_CODE[code];
  return {
    status,
    headers: { 'content-type': 'application/json', [SHOULD_RETRY]: String(isWorthRepeating) },
    body: JSON.stringify({ error: { type, code, message } }),
  };
}

/** The same answer to a request that must never be sent twice. */
export function withoutRepeat(answer: StripeAnswer): StripeAnswer {
  return { ...answer, headers: { ...answer.headers, [SHOULD_RETRY]: 'false' } };
}
