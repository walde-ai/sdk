import type { LocalEventDispatchDocument } from '@/sdk/domain/entities/trigger-run';

/**
 * Output port for publishing one application event to the tasks of the
 * running `walde dev`: the local stand-in, from a terminal or a script,
 * for a publication on the site's topic. The dev server delivers the event
 * to every task of the workspace that subscribes to its name and answers
 * one delivery per task.
 */

export interface LocalEventPublishRequest {
  /** The event name, which must be one a task of the workspace subscribes to. */
  readonly name: string;
  /** The payload of the event, a JSON object. */
  readonly data: Readonly<Record<string, unknown>>;
  /** The port `walde dev` serves on. */
  readonly port: number;
}

export interface ILocalEventPublisher {
  /**
   * Publishes the event and answers the deliveries it produced. Throws
   * `WaldeConfigurationError` when `walde dev` is not running,
   * `WaldeValidationError` when no task subscribes to the name or the body
   * is refused, and `WaldeUnexpectedError` for any other answer.
   */
  publish(request: LocalEventPublishRequest): Promise<LocalEventDispatchDocument>;
}
