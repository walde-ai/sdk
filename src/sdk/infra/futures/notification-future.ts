import { Future, err } from '@/std';
import type { Result } from '@/std';
import {
  NotificationTarget,
} from '@/sdk/domain/entities/notification-target';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import type { WaldeCloudRelay } from './walde-cloud-future';
import { NotificationTargetFuture } from './notification-push-future';

export interface NotificationParams {
  title: string;
  body: string;
}

/**
 * Future produced by `WaldeCloud.notification(...)`. Collects the
 * notification payload, then `.to([...targets])` selects the destinations and
 * returns a {@link NotificationTargetFuture}, whose `.push()` yields the
 * terminal publish future. It is an intermediate builder.
 */
export class NotificationFuture extends Future<void, WaldeCloudRelay> {
  constructor(parent: WaldeCloudRelay, private readonly params: NotificationParams) {
    super({ parent });
  }

  to(targets: NotificationTarget[]): NotificationTargetFuture {
    return new NotificationTargetFuture(this.parent, this.params, targets);
  }

  getParams(): NotificationParams {
    return this.params;
  }

  async resolve(): Promise<Result<void, Error>> {
    return err(
      new WaldeConfigurationError('Call .notification(...).to([...]).push().resolve() to send.'),
    );
  }
}
