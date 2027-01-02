/** The invocation that notifies, as the platform is told. */
export interface StaffNotificationInvocation {
  /** The name of the task whose code runs. */
  readonly task: string;
  /** The id that every line of its log carries. */
  readonly executionId: string;
}

export interface StaffNotification {
  readonly title: string;
  readonly body: string;
  /** The case that it is about, or null for none. */
  readonly caseId: string | null;
  /** The same for a repeat of the same notification, so that the staff get it once. */
  readonly key: string;
}

/** What Walde answers for a notification that it has accepted. */
export interface SentStaffNotification {
  readonly notificationId: string;
}

/**
 * The way to Walde's staff, for one notification. It rejects with a
 * `WaldeStaffNotificationError` for a refusal, and with a `WaldeSystemError`
 * when Walde does not confirm.
 */
export interface IStaffNotificationGateway {
  notify(notification: StaffNotification): Promise<SentStaffNotification>;
}

export interface IStaffNotificationGatewayFactory {
  /** @throws WaldeUsageError where there is no way to the staff, such as outside a deployed task */
  create(invocation: StaffNotificationInvocation): IStaffNotificationGateway;
}
