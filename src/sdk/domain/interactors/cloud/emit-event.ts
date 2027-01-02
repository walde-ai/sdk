import { Result, ok, err } from '@/std';
import { WaldeCloudEvent } from '@/sdk/domain/entities/walde-cloud-event';
import { isPlatformEventName, platformEventRefusalOf } from '@/sdk/domain/entities/walde-event';
import { WaldeValidationError } from '@/sdk/domain/errors';
import { IEventPublisher } from '@/sdk/domain/ports/out/event-publisher';

/**
 * Emits one pre-built event to the site's notification topic.
 *
 * This is the raw primitive: the caller supplies the full envelope, and the
 * interactor hands it to the publisher. It returns `Result<void, WaldeError>`,
 * surfacing a transient publish failure as an `Err`. An event of the platform
 * is refused here too, since the envelope of a raw call names any `op`.
 */
export class EmitEvent {
  constructor(private readonly publisher: IEventPublisher) {}

  async execute(event: WaldeCloudEvent): Promise<Result<void, Error>> {
    if (isPlatformEventName(event.op)) {
      return err(new WaldeValidationError(platformEventRefusalOf(event.op), { eventName: event.op, issues: [] }));
    }
    try {
      await this.publisher.publish(event);
      return ok(undefined);
    } catch (error) {
      return err(error instanceof Error ? error : new Error(String(error)));
    }
  }
}
