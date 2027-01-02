import type { Result } from '@/std';
import type { WaldeStaffNotificationParams } from '@/sdk/domain/entities/staff-notification';
import type { WaldeError } from '@/sdk/domain/errors';
import type { SentStaffNotification } from '@/sdk/domain/ports/out/staff-notification-gateway';

/** A notification to Walde's staff: resolve it to send it. */
export interface WaldeStaffNotificationResolvable {
  resolve(): Promise<Result<SentStaffNotification, WaldeError>>;
}

/** The people who run Walde, `this.cloud().waldeStaff()`. They are not the staff of the business. */
export interface WaldeCloudStaffOperations {
  /**
   * Tells them about something that the application cannot handle alone. A
   * result says that Walde has the notification and takes care of the email.
   * An account can send 20 on one day, and one site of it 10.
   */
  notify(notification: WaldeStaffNotificationParams): WaldeStaffNotificationResolvable;
}
