import { Future, ok, err } from '@/std';
import type { Result } from '@/std';
import {
  NotificationTarget,
} from '@/sdk/domain/entities/notification-target';
import { PushNotification } from '@/sdk/domain/interactors/cloud/push-notification';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import type { WaldeCloudRelay } from './walde-cloud-future';
import { NotificationParams } from './notification-future';

/**
 * Intermediate future produced by `NotificationFuture.to([...targets])`. It
 * binds the selected destinations and exposes `.push()`, which yields the
 * terminal {@link NotificationPushFuture}. Resolving this future directly is a
 * usage error: callers must `.push()` first.
 */
export class NotificationTargetFuture extends Future<void, WaldeCloudRelay> {
  constructor(
    parent: WaldeCloudRelay,
    private readonly params: NotificationParams,
    private readonly targets: NotificationTarget[],
  ) {
    super({ parent });
  }

  push(): NotificationPushFuture {
    return new NotificationPushFuture(this.parent, this.params, this.targets);
  }

  getTargets(): NotificationTarget[] {
    return this.targets;
  }

  async resolve(): Promise<Result<void, Error>> {
    return err(
      new WaldeConfigurationError('Call .to([...]).push().resolve() to send a notification.'),
    );
  }
}

/**
 * Terminal future for
 * `cloud.notification({ title, body }).to([...targets]).push()`.
 *
 * Maps each {@link NotificationTarget} to its wire target string and emits one
 * `notification.admin` event per target.
 */
export class NotificationPushFuture extends Future<void, WaldeCloudRelay> {
  constructor(
    parent: WaldeCloudRelay,
    private readonly params: NotificationParams,
    private readonly targets: NotificationTarget[],
  ) {
    super({ parent });
  }

  async resolve(): Promise<Result<void, Error>> {
    try {
      const resolved = this.parent.resolveDependencies();
      const pushNotification = new PushNotification(resolved.publisher);
      return await pushNotification.execute({
        tenantId: resolved.tenantId,
        targets: this.targets,
        title: this.params.title,
        body: this.params.body,
      });
    } catch (error) {
      return err(error instanceof Error ? error : new Error(String(error)));
    }
  }
}
