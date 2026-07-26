/**
 * The canonical event-envelope version. Decoupled from any release date: it
 * denotes the envelope *format* version, introduced by the first version of
 * the notification bus.
 */
export const EVENT_ENVELOPE_VERSION = '2026-06-22';

/**
 * The single operation type supported by the first version of the bus.
 * Dispatchers route on this string.
 */
export const NOTIFICATION_ADMIN_OP = 'notification.admin';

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
 * The event envelope published to a `{siteId}-events` topic.
 *
 * All four fields are required. `version` is {@link EVENT_ENVELOPE_VERSION},
 * `op` is an operation type string, `target` is a destination string, and
 * `data` is the op-specific payload object.
 */
export interface WaldeCloudEventEnvelope {
  version: string;
  op: string;
  target: string;
  data: NotificationData;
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
