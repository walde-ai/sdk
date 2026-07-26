import { Result, ok, err } from '@/std';
import { WaldeCloudEvent } from '@/sdk/domain/entities/walde-cloud-event';
import {
  NotificationTarget,
  resolveNotificationTarget,
} from '@/sdk/domain/entities/notification-target';
import { IEventPublisher } from '@/sdk/domain/ports/out/event-publisher';
import { WaldeUsageError } from '@/sdk/domain/errors';

export interface PushNotificationInput {
  tenantId: string;
  targets: NotificationTarget[];
  title: string;
  body: string;
}

/**
 * Convenience interactor for the `notification.admin` use case.
 *
 * Maps each {@link NotificationTarget} to its wire target string, builds an
 * admin-notification event per resolved target, and emits one event per
 * target. For `NotificationTarget.Admin` (the single supported target today)
 * this produces exactly one event addressed to `tenant:<tenantId>`.
 */
export class PushNotification {
  constructor(private readonly publisher: IEventPublisher) {}

  async execute(input: PushNotificationInput): Promise<Result<void, Error>> {
    try {
      if (!input.tenantId) {
        return err(new Error('tenantId is required to push a notification'));
      }
      if (input.targets.length === 0) {
        return err(new Error('at least one notification target is required'));
      }
      if (!input.title) {
        return err(new Error('title is required to push a notification'));
      }
      if (!input.body) {
        return err(new Error('body is required to push a notification'));
      }

      for (const target of input.targets) {
        // CapabilityGap is a project-topic-only target produced solely by the
        // Coder tool via the project-event HTTP path. It must not be producible
        // from user Cloud-Lambda code through this direct-SNS path.
        if (target === NotificationTarget.CapabilityGap) {
          return err(new WaldeUsageError(
            'NotificationTarget.CapabilityGap cannot be produced from user Cloud-Lambda code; it is only available on the project-event HTTP path',
            { target }
          ));
        }
        const targetString = resolveNotificationTarget(target, input.tenantId);
        const event = WaldeCloudEvent.forAdminNotification({
          tenantId: input.tenantId,
          title: input.title,
          body: input.body,
        });
        // The target string is resolved from the target enum; for Admin it
        // equals `tenant:<tenantId>` which forAdminNotification already uses.
        // Emit using the resolved target so future multi-target expansion
        // remains correct.
        await this.publisher.publish(
          new WaldeCloudEvent({ ...event.envelope, target: targetString }),
        );
      }
      return ok(undefined);
    } catch (error) {
      return err(error instanceof Error ? error : new Error(String(error)));
    }
  }
}
