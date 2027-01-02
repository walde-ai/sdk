import { Future, Result, err, ok } from '@/std';
import type { WaldeStaffNotificationParams } from '@/sdk/domain/entities/staff-notification';
import { toWaldeError } from '@/sdk/domain/errors';
import type { WaldeError } from '@/sdk/domain/errors';
import type { RunCloudStaffNotification } from '@/sdk/domain/interactors/walde-staff/run-cloud-staff-notification';
import type { WaldeCloudStaffOperations } from '@/sdk/domain/ports/in/cloud-walde-staff-operations';
import type { SentStaffNotification } from '@/sdk/domain/ports/out/staff-notification-gateway';

/** `this.cloud().waldeStaff()`: the way of a task to the people who run Walde. */
export class CloudWaldeStaffFuture implements WaldeCloudStaffOperations {
  constructor(private readonly operation: Pick<RunCloudStaffNotification, 'execute'>) {}

  notify(notification: WaldeStaffNotificationParams): CloudStaffNotificationFuture {
    return new CloudStaffNotificationFuture(async () => await this.operation.execute(notification));
  }
}

/** One notification, which goes out each time it is resolved. Never mediated. */
export class CloudStaffNotificationFuture extends Future<SentStaffNotification, undefined> {
  constructor(private readonly run: () => Promise<SentStaffNotification>) {
    super({ parent: undefined });
  }

  async resolve(): Promise<Result<SentStaffNotification, WaldeError>> {
    try {
      return ok(await this.run());
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}
