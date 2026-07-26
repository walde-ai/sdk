import { Result, ok, err } from '@/std';
import { WaldeCloudEvent } from '@/sdk/domain/entities/walde-cloud-event';
import { IEventPublisher } from '@/sdk/domain/ports/out/event-publisher';

/**
 * Emits one pre-built event to the site's notification topic.
 *
 * This is the raw primitive: the caller supplies the full envelope, and the
 * interactor hands it to the publisher. It returns `Result<void, WaldeError>`,
 * surfacing a transient publish failure as an `Err`.
 */
export class EmitEvent {
  constructor(private readonly publisher: IEventPublisher) {}

  async execute(event: WaldeCloudEvent): Promise<Result<void, Error>> {
    try {
      await this.publisher.publish(event);
      return ok(undefined);
    } catch (error) {
      return err(error instanceof Error ? error : new Error(String(error)));
    }
  }
}
