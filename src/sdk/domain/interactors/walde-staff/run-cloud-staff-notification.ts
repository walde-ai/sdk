import type { WaldeGrantSet } from '@/sdk/domain/entities/grant/walde-grant-set';
import { WaldeStaff } from '@/sdk/domain/entities/grant/walde-staff-grant';
import type { RepeatableSendCount } from '@/sdk/domain/entities/repeatable-send-count';
import { checkStaffNotification, type WaldeStaffNotificationParams } from '@/sdk/domain/entities/staff-notification';
import { WaldeStaffAccessError } from '@/sdk/domain/errors';
import type { IStaffNotificationGatewayFactory, SentStaffNotification, StaffNotificationInvocation } from '@/sdk/domain/ports/out/staff-notification-gateway';

/** The invocation in progress, with what makes its notifications the same when it runs again. */
export interface RunningStaffNotificationInvocation extends StaffNotificationInvocation {
  /** The same when the platform runs the same work again: a message delivered twice, or a new attempt of a step. */
  readonly eventId: string;
  /** The case of the running step, or null outside a workflow. */
  readonly ownCase: string | null;
  readonly sends: RepeatableSendCount;
}

export interface RunCloudStaffNotificationDependencies {
  readonly grants: WaldeGrantSet;
  readonly gateways: () => IStaffNotificationGatewayFactory;
  /** It throws outside an invocation. */
  readonly invocation: () => RunningStaffNotificationInvocation;
  /** A short text that stands for a longer one. */
  readonly digestOf: (text: string) => string;
}

/** Notifies Walde's staff for a handler. The grant is checked here too, because the push does not check the types of a project. */
export class RunCloudStaffNotification {
  constructor(private readonly dependencies: RunCloudStaffNotificationDependencies) {}

  async execute(notification: WaldeStaffNotificationParams): Promise<SentStaffNotification> {
    const { grants, gateways, invocation, digestOf } = this.dependencies;
    if (!grants.covers(WaldeStaff, 'notify')) {
      const { handlerName: handler } = grants;
      throw new WaldeStaffAccessError(`The handler ${handler} may not notify Walde's staff. Add WaldeStaff.grant().notify() to its readonly permissions.`, { handler });
    }
    checkStaffNotification(notification);
    const { task, executionId, eventId, ownCase, sends } = invocation();
    const { title, body } = notification;
    const caseId = notification.case?.id ?? ownCase;
    const alike = digestOf(JSON.stringify([task, eventId, title, body, caseId]));
    const place = sends.take(alike);
    try {
      return await gateways().create({ task, executionId }).notify({ title, body, caseId, key: `${alike}.${place}` });
    } catch (error) {
      sends.giveBack(alike, place);
      throw error;
    }
  }
}
