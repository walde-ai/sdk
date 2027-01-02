import { type StripeCapability, SUPPORTED_STRIPE_REQUESTS } from './supported-stripe-requests';

/** A request as Stripe's client makes it. Nothing about it has been checked. */
export interface StripeRequestText {
  readonly method: string;
  /** Without the query. */
  readonly path: string;
  /** Without the question mark; empty when there is none. */
  readonly query: string;
  /** Parameters in the encoding of a form; empty when there are none. */
  readonly body: string;
}

/** Why Walde sends a request to nobody. */
export type StripeRequestRefusal = 'walde_not_supported' | 'walde_card_data';

export type StripeRequestClass =
  /** `template` is the method and the path without ids, for the log. */
  | { readonly kind: 'supported'; readonly capability: StripeCapability; readonly template: string }
  | { readonly kind: 'refused'; readonly code: StripeRequestRefusal; readonly message: string };

/**
 * One part of a path. A path in any other spelling is refused and never
 * repaired: with a slash too many, an encoded character, a dot, or a query.
 * An id that a person chose, such as the one of a coupon, can hold characters
 * that are not here.
 */
const PART = '[A-Za-z0-9_-]+';

interface SupportedPattern {
  readonly capability: StripeCapability;
  readonly template: string;
  readonly pattern: RegExp;
  /** How many parts are written out. The request with the most wins, so `search` is never read as an id. */
  readonly literalParts: number;
}

const PATTERNS: readonly SupportedPattern[] = (Object.keys(SUPPORTED_STRIPE_REQUESTS) as StripeCapability[])
  .flatMap((capability) => SUPPORTED_STRIPE_REQUESTS[capability].map((template) => ({
    capability,
    template,
    pattern: new RegExp(`^${template.replaceAll(':id', PART)}$`),
    literalParts: template.split('/').filter((part) => part !== ':id').length,
  })))
  .sort((left, right) => right.literalParts - left.literalParts);

/** What a card number and its security code are called, below each of the objects that take a card. */
const CARD_OBJECTS: ReadonlySet<string> = new Set(['card', 'source']);
const CARD_FIELDS: ReadonlySet<string> = new Set(['number', 'cvc']);

/** Parameters that send the money of a payment to another Stripe account. */
const OTHER_ACCOUNT_FIELDS: ReadonlySet<string> = new Set(['transfer_data', 'on_behalf_of']);

/** What a project writes on an object as it likes. No name below it means anything to Stripe. */
const METADATA = 'metadata';

/** Stripe calls what sends money back by this name, in every request that has it. */
const REFUND_FIELD = /^refund(_|$)/;

/**
 * What a request needs, or why no task can send it. The method and the path
 * count exactly as they are written.
 */
export function classifyStripeRequest({ method, path, query, body }: StripeRequestText): StripeRequestClass {
  const line = `${method} ${path}`;
  const found = PATTERNS.find(({ pattern }) => pattern.test(line));
  if (found === undefined) {
    return refused('walde_not_supported', 'Walde does not send this request to Stripe. A task reaches payments, customers, products, prices, subscriptions, invoices, refunds and the billing portal.');
  }
  const names = [query, body].flatMap(parameterNamesOf);
  if (names.some(isCardData)) {
    return refused('walde_card_data', "The request holds a card number. Card numbers go from the browser to Stripe: use Stripe's checkout page or its payment fields.");
  }
  if (names.some((parts) => parts.some((part) => OTHER_ACCOUNT_FIELDS.has(part)))) {
    return refused('walde_not_supported', 'Walde does not send money to another Stripe account, so transfer_data and on_behalf_of are not supported.');
  }
  const sendsMoneyBack = found.capability === 'write' && names.some((parts) => parts.some((part) => REFUND_FIELD.test(part)));
  return { kind: 'supported', capability: sendsMoneyBack ? 'refund' : found.capability, template: found.template };
}

function refused(code: StripeRequestRefusal, message: string): StripeRequestClass {
  return { kind: 'refused', code, message };
}

/** The names of the parameters, each in its parts: `payment_method_data[card][number]` has three. What is below `metadata` is left out. */
function parameterNamesOf(text: string): readonly (readonly string[])[] {
  return [...new URLSearchParams(text).keys()].map((name) => {
    const parts = name.toLowerCase().split(/[[\]]+/).map((part) => part.trim()).filter((part) => part !== '');
    const metadataAt = parts.indexOf(METADATA);
    return metadataAt === -1 ? parts : parts.slice(0, metadataAt);
  });
}

function isCardData(parts: readonly string[]): boolean {
  return parts.some((part, index) => CARD_OBJECTS.has(part) && CARD_FIELDS.has(parts[index + 1] ?? ''));
}
