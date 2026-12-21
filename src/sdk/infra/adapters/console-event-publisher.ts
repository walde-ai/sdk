import { NOTIFICATION_OP_PREFIX, WaldeCloudEvent } from '@/sdk/domain/entities/walde-cloud-event';
import { IEventPublisher } from '@/sdk/domain/ports/out/event-publisher';
import { localEventDispatcherSlot } from './local-event-dispatcher-slot';

/**
 * Publishes one event locally instead of through SNS — the
 * local-development stand-in for the site's topic and its subscriptions.
 *
 * `WaldeDevServer` injects the local sentinel configuration source, whose
 * sentinel topic ARN `MakeWaldeCloud` recognizes, and the factory wires
 * this publisher whenever it resolves that sentinel, so the documented
 * no-argument handler pattern works unchanged under `walde dev`. The
 * publisher routes by namespace:
 *
 * - a notification (`notification.*`) is logged, with its `op`, `target`,
 *   `title`, and `body`, to the dev server's console — the stream
 *   `walde dev` prefixes with `[api] `. Nothing is emailed locally.
 * - any other envelope is an application event: it goes to the local event
 *   dispatcher the dev server installed, which delivers it to the
 *   subscribed tasks of the process; without one — a script, a unit test
 *   that publishes directly — it is logged as published outside
 *   `walde dev` and goes no further.
 */
export class ConsoleEventPublisher implements IEventPublisher {
  async publish(event: WaldeCloudEvent): Promise<void> {
    const { op, target, data } = event.envelope;
    if (op.startsWith(NOTIFICATION_OP_PREFIX)) {
      const notification = data as { title: string; body: string };
      const indentedBody = notification.body
        .split('\n')
        .map((line) => `  ${line}`)
        .join('\n');
      console.log(
        [
          'Notification received by the local relay (nothing is emailed under walde dev):',
          `  op:     ${op}`,
          `  target: ${target}`,
          `  title:  ${notification.title}`,
          '  body:',
          indentedBody,
        ].join('\n')
      );
      return;
    }

    const dispatcher = localEventDispatcherSlot();
    if (dispatcher === null) {
      console.log(
        [
          `Event published outside walde dev: ${op}`,
          `  target: ${target}`,
          '  (an application event is delivered to its subscribers by the walde dev server and by a deploy, never by this process)',
        ].join('\n')
      );
      return;
    }
    await dispatcher.dispatch({ envelope: event.envelope });
  }
}
