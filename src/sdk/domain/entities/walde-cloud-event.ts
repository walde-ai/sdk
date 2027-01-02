/**
 * The envelope of the bus. This module imports nothing: a parity test in
 * the API transpiles and evaluates it alone to pin that the platform and the
 * SDK agree on every constant below.
 */

/**
 * The canonical event-envelope version. Decoupled from any release date: it
 * denotes the envelope *format* version, introduced by the first version of
 * the notification bus.
 */
export const EVENT_ENVELOPE_VERSION = '2026-06-22';

/**
 * The single operation type the notification bus published first.
 * Dispatchers route on this string.
 */
export const NOTIFICATION_ADMIN_OP = 'notification.admin';

/**
 * The op prefix of every notification on the bus. The local publisher routes
 * by it — a notification is logged, anything else is an application event —
 * and the subscription of the control plane filters on it.
 */
export const NOTIFICATION_OP_PREFIX = 'notification.';

/**
 * The op of the tick EventBridge Scheduler puts on a Task's schedule queue
 * (spec `issues/2026-12-15-scheduled-event-triggers`, part 2). It is the
 * platform's own event, reserved beside the notifications, and never an
 * application event name.
 */
export const SCHEDULE_TICK_OP = 'walde.schedule.tick';

/** A message that a customer sent to a WhatsApp number of the site. */
export const WHATSAPP_MESSAGE_EVENT_NAME = 'walde.whatsapp.message';

/** What became of a message that the site sent from a WhatsApp number of its own. */
export const WHATSAPP_STATUS_EVENT_NAME = 'walde.whatsapp.status';

/** The types of Stripe's events that a Task may subscribe to, as Stripe writes them. */
export const STRIPE_EVENT_TYPES = [
  'checkout.session.completed',
  'checkout.session.async_payment_succeeded',
  'checkout.session.async_payment_failed',
  'checkout.session.expired',
  'payment_intent.succeeded',
  'payment_intent.payment_failed',
  'payment_intent.canceled',
  'setup_intent.succeeded',
  'charge.refunded',
  'charge.dispute.created',
  'charge.dispute.closed',
  'customer.created',
  'customer.updated',
  'customer.deleted',
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'customer.subscription.trial_will_end',
  'invoice.paid',
  'invoice.payment_failed',
  'invoice.payment_action_required',
] as const;

/** A type of Stripe's events that a task can subscribe to. */
export type WaldeStripeEventType = (typeof STRIPE_EVENT_TYPES)[number];

/** What the names of Stripe's events start with on the bus. */
export const STRIPE_EVENT_PREFIX = 'walde.stripe.';

/** The name of an event of Stripe on the bus, where a name has no underscore. */
export function stripeEventName(type: WaldeStripeEventType): string {
  return `${STRIPE_EVENT_PREFIX}${type.replaceAll('_', '-')}`;
}

/**
 * The only events of the platform that a Task may subscribe to. Every other
 * name under a reserved prefix stays refused. The SDK refuses to publish
 * these; the topic itself does not, so a call to SNS with the role of a task
 * still can. The API's `notification-constants.ts` has the same list,
 * which a parity test compares.
 */
export const PLATFORM_EVENT_NAMES: readonly string[] = Object.freeze([
  WHATSAPP_MESSAGE_EVENT_NAME, WHATSAPP_STATUS_EVENT_NAME, ...STRIPE_EVENT_TYPES.map(stripeEventName),
]);

/**
 * The target prefix of an envelope that concerns a site: `site:<siteId>` is
 * the target of every schedule tick and of every event a Task publishes.
 */
export const SITE_TARGET_PREFIX = 'site:';

/**
 * The message attribute that marks a record as the readiness probe of the
 * event triggers (part 3), never an invocation: its value is the nonce the
 * deploy reads back from the dead-letter queue.
 */
export const WALDE_PROBE_ATTRIBUTE = 'WaldeProbe';

/** The largest serialized `data` an envelope carries: a static input or an event payload. */
export const EVENT_DATA_MAX_BYTES = 64 * 1024;

/**
 * The op-specific payload for `notification.admin`: a titled, bodied message
 * delivered to the tenant's admin contact.
 */
export interface NotificationAdminData {
  title: string;
  body: string;
}

/**
 * The op-specific payload, keyed by op string. Each op declares its own data
 * shape; only `notification.admin` exists today.
 */
export type NotificationData = NotificationAdminData;

/**
 * The payload of an application event: a JSON object whose shape the
 * event's schema alone decides. The publisher validates it against that
 * schema before it reaches the bus, every subscriber validates it again on
 * arrival, and the platform never reads it.
 */
export type ApplicationEventData = Readonly<Record<string, unknown>>;

/**
 * What names the publisher of an application event: the task whose
 * execution is active, `cli` under `walde event emit`, or `external`
 * outside any execution.
 */
export const EXTERNAL_EVENT_SOURCE = 'external';

/**
 * The event envelope published to a `{siteId}-events` topic, and the one a
 * schedule tick or an application event is written to a Task's queue with.
 *
 * The four original fields are required. `version` is
 * {@link EVENT_ENVELOPE_VERSION}, `op` is an operation type string, `target`
 * is a destination string, and `data` is the op-specific payload object.
 *
 * Three fields are optional and additive under the `2026-06-22` version: a
 * notification envelope may carry them or not, and a schedule tick or an
 * application event carries all three. `id` identifies the publication (the
 * Scheduler execution id of a tick, the publisher's event id of an event), so
 * a handler keeps itself idempotent with it; `time` is the instant it names,
 * in ISO 8601; `source` names what produced it, the id of the schedule
 * trigger, the publishing task's name, `cli`, or `external`.
 */
export interface WaldeCloudEventEnvelope {
  version: string;
  op: string;
  target: string;
  data: NotificationData | ApplicationEventData;
  readonly id?: string;
  readonly time?: string;
  readonly source?: string;
}

/** What builds an application event: the site, the event's name and payload, the publication's id and instant, and what published it. */
export interface ApplicationEventParams {
  /** The site the event belongs to; the envelope targets `site:<siteId>`. */
  readonly siteId: string;
  /** The event name, which the publisher set as the SNS `op` attribute and a subscription filters on. */
  readonly name: string;
  /** The payload, as the event's schema parsed it. */
  readonly data: ApplicationEventData;
  /** The id the publisher minted for this publication, a UUID v4. */
  readonly id: string;
  /** The publication instant, ISO 8601. */
  readonly time: string;
  /** What published the event: a task's name, `cli`, or `external`. */
  readonly source: string;
}

/**
 * Value object representing one event ready to publish to a site's
 * notification topic. Construction validates the envelope's structural
 * invariants (non-empty version/op/target); the publisher only needs to
 * serialize it and set the `op` message attribute.
 */
export class WaldeCloudEvent {
  constructor(public readonly envelope: WaldeCloudEventEnvelope) {}

  /**
   * Build a `notification.admin` event targeted at a tenant's admin contact.
   */
  static forAdminNotification(params: { tenantId: string; title: string; body: string }): WaldeCloudEvent {
    if (!params.tenantId) {
      throw new Error('tenantId is required for an admin notification');
    }
    if (!params.title) {
      throw new Error('title is required for an admin notification');
    }
    if (!params.body) {
      throw new Error('body is required for an admin notification');
    }
    return new WaldeCloudEvent({
      version: EVENT_ENVELOPE_VERSION,
      op: NOTIFICATION_ADMIN_OP,
      target: `tenant:${params.tenantId}`,
      data: { title: params.title, body: params.body },
    });
  }

  /**
   * Build the envelope of an application event a Task publishes: the name
   * as `op`, the site as the target, the payload as `data`, and the three
   * additive fields every event carries. The name's rule is applied where
   * the definition is built (`WaldeEvent.define`) and again where a record
   * is delivered; this module imports nothing, so a parity test can
   * evaluate it alone, and it checks the two structural invariants only.
   */
  static forApplication(params: ApplicationEventParams): WaldeCloudEvent {
    if (params.siteId === '') {
      throw new Error('siteId is required for an application event');
    }
    if (typeof params.data !== 'object' || params.data === null || Array.isArray(params.data)) {
      throw new Error(`The payload of the event "${params.name}" is not a plain object.`);
    }
    return new WaldeCloudEvent({
      version: EVENT_ENVELOPE_VERSION,
      op: params.name,
      target: `${SITE_TARGET_PREFIX}${params.siteId}`,
      id: params.id,
      time: params.time,
      source: params.source,
      data: params.data,
    });
  }

  /**
   * The `op` string, surfaced for the SNS `op` message attribute.
   */
  get op(): string {
    return this.envelope.op;
  }

  /**
   * Serialized envelope body for the SNS `Message`.
   */
  toJSON(): string {
    return JSON.stringify(this.envelope);
  }
}
