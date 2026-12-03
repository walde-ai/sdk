import { WaldeCloudEvent } from '@/sdk/domain/entities/walde-cloud-event';
import { IEventPublisher } from '@/sdk/domain/ports/out/event-publisher';

/**
 * Publishes one event to the console instead of SNS — the local-development
 * stand-in for the notification relay's first hop.
 *
 * `WaldeDevServer` injects the local sentinel configuration source, whose
 * sentinel topic ARN `MakeWaldeCloud` recognizes, and the factory wires
 * this publisher whenever it resolves that sentinel, so the documented
 * no-argument handler pattern works unchanged under `walde dev`: every
 * event that production would publish to the site's `{siteId}-events` SNS
 * topic (and the dispatcher would deliver as an email) is instead logged,
 * with its `op`, `target`, `title`, and `body`, to the dev server's
 * console — the stream `walde dev` prefixes with `[api] `. Nothing is
 * emailed locally.
 */
export class ConsoleEventPublisher implements IEventPublisher {
  async publish(event: WaldeCloudEvent): Promise<void> {
    const { target, data } = event.envelope;
    const indentedBody = data.body
      .split('\n')
      .map((line) => `  ${line}`)
      .join('\n');
    console.log(
      [
        'Notification received by the local relay (nothing is emailed under walde dev):',
        `  op:     ${event.op}`,
        `  target: ${target}`,
        `  title:  ${data.title}`,
        '  body:',
        indentedBody,
      ].join('\n')
    );
  }
}
