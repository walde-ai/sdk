/**
 * The destination of a notification.
 *
 * Exported from the SDK node entry as `NotificationTarget`. `Admin` maps to
 * the literal `tenant:<tenant-id>` target at publish time.
 *
 * `CapabilityGap` (wire `capability-gap`) is a project-topic-only target: it
 * is meaningful only on the project-event HTTP path (used solely by the Coder
 * tool) and is rejected by the direct-SNS `PushNotification` interactor at
 * resolve time, so user Cloud-Lambda code cannot produce a capability-gap
 * event.
 */
export enum NotificationTarget {
  Admin = 'Admin',
  /**
   * Reserved project-topic-only target. The direct-SNS `PushNotification`
   * interactor rejects it with a `WaldeUsageError`; only the project-event
   * HTTP path (the Coder tool) may produce it.
   */
  CapabilityGap = 'CapabilityGap',
}

/**
 * The wire string for the reserved `capability-gap` target.
 */
export const CAPABILITY_GAP_TARGET = 'capability-gap';

/**
 * Resolves a {@link NotificationTarget} to its wire `target` string for the
 * given tenant id.
 *
 * `NotificationTarget.Admin` resolves to `tenant:<tenantId>`.
 * `NotificationTarget.CapabilityGap` resolves to the reserved
 * `capability-gap` constant. An unknown target throws rather than silently
 * producing a malformed envelope.
 */
export function resolveNotificationTarget(target: NotificationTarget, tenantId: string): string {
  switch (target) {
    case NotificationTarget.Admin:
      return `tenant:${tenantId}`;
    case NotificationTarget.CapabilityGap:
      return CAPABILITY_GAP_TARGET;
    default:
      throw new Error(`Unknown notification target: ${target as string}`);
  }
}
