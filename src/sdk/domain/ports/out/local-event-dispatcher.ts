import type { WaldeCloudEventEnvelope } from '@/sdk/domain/entities/walde-cloud-event';
import type { LocalEventDelivery } from '@/sdk/domain/entities/trigger-run';

/**
 * The local stand-in for the site's topic and its subscriptions, installed
 * by the dev server behind `walde dev` (spec
 * `issues/2026-12-15-scheduled-event-triggers`, part 3).
 *
 * In a Lambda an application event reaches the site's topic, and every
 * task whose subscription filters on its name receives it through its own
 * queue. Locally nothing is deployed: `ConsoleEventPublisher`, which the
 * local configuration routes every publish to, hands an application event
 * to the dispatcher installed through this port, and the dispatcher
 * delivers it to the subscribed tasks of the process, in task name order,
 * through the same record and runtime a queue record goes through. A
 * subscriber's outcome never fails the publisher and nothing is retried
 * locally, as a publish's success never depends on a subscriber in a
 * Lambda.
 */

export interface LocalEventDispatchInput {
  /** The envelope as it was published: its `op` is the event name and its `source` the publisher. */
  readonly envelope: WaldeCloudEventEnvelope;
}

export interface ILocalEventDispatcher {
  /**
   * Delivers the envelope to every loaded task with an event trigger of
   * its name, in task name order, and answers one delivery per task. A
   * name nothing subscribes to answers an empty list.
   */
  dispatch(input: LocalEventDispatchInput): Promise<readonly LocalEventDelivery[]>;
}
