/**
 * The destination of a notification.
 *
 * Exported from the SDK node entry as `NotificationTarget`. `Admin` maps to
 * the literal `tenant:<tenant-id>` target at publish time.
 */
export enum NotificationTarget {
  Admin = 'Admin',
}

/**
 * Resolves a {@link NotificationTarget} to its wire `target` string for the
 * given tenant id.
 *
 * `NotificationTarget.Admin` resolves to `tenant:<tenantId>`. An unknown
 * target throws rather than silently producing a malformed envelope.
 */
export function resolveNotificationTarget(target: NotificationTarget, tenantId: string): string {
  switch (target) {
    case NotificationTarget.Admin:
      return `tenant:${tenantId}`;
    default:
      throw new Error(`Unknown notification target: ${target as string}`);
  }
}
