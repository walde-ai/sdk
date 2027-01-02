import { WaldeValidationError } from '@/sdk/domain/errors';
import { TEXT, TEXTS, objectOf, oneOf, payloadSchemaOf } from './platform-event-payload';
import { STRIPE_EVENT_TYPES, type WaldeStripeEventType, stripeEventName } from './walde-cloud-event';
import { type WaldeEventDefinition, definePlatformEvent } from './walde-event';

const MODES = ['test', 'live'] as const;

/**
 * An event of the stage's Stripe account, the payload of `WaldeStripe.event()`.
 * It names the object and does not hold it. Events can arrive twice and in any
 * order, so a task reads the object from Stripe for its present state.
 */
export interface WaldeStripeEvent {
  /** Stripe's id of the event, the same when it arrives again. It is also `this.context.event.id`. */
  readonly id: string;
  readonly type: WaldeStripeEventType;
  /** When Stripe made the event, in ISO 8601. */
  readonly createdAt: string;
  readonly mode: (typeof MODES)[number];
  /** The id of the site that gets the event. */
  readonly site: string;
  readonly objectId: string;
  /** Such as `checkout.session`. */
  readonly objectType: string;
  /**
   * The metadata of the object. `walde_site` is the id of the site whose code
   * created it: every site that uses the same Stripe account gets the event.
   */
  readonly metadata: Readonly<Record<string, string>>;
}

/** One schema for all types, so a task that subscribes to several has one `inputSchema`. */
const PAYLOAD = payloadSchemaOf(objectOf<WaldeStripeEvent>({
  id: TEXT,
  type: oneOf(STRIPE_EVENT_TYPES),
  createdAt: TEXT,
  mode: oneOf(MODES),
  site: TEXT,
  objectId: TEXT,
  objectType: TEXT,
  metadata: TEXTS,
}));

/** @throws WaldeValidationError for a type that the compiler did not check */
export function stripeEventDefinition(type: WaldeStripeEventType): WaldeEventDefinition<WaldeStripeEvent> {
  if (!STRIPE_EVENT_TYPES.includes(type)) {
    throw new WaldeValidationError(`A task cannot subscribe to Stripe's event "${String(type)}". It can subscribe to: ${STRIPE_EVENT_TYPES.join(', ')}.`, { type });
  }
  return definePlatformEvent({ name: stripeEventName(type), payload: PAYLOAD });
}
