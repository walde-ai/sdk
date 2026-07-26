import { Future, ok, err } from '@/std';
import type { Result } from '@/std';
import { IEventPublisher } from '@/sdk/domain/ports/out/event-publisher';
import { WaldeCloudEventEnvelope } from '@/sdk/domain/entities/walde-cloud-event';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import { CloudEventFuture } from './cloud-event-future';
import { NotificationFuture } from './notification-future';

/**
 * Resolved dependencies for a `WaldeCloud` publish, handed to terminal
 * futures via {@link WaldeCloud.resolveDependencies}.
 */
export interface WaldeCloudResolved {
  publisher: IEventPublisher;
  tenantId: string;
}

/**
 * Root future returned by {@link MakeWaldeCloud}. It is a thin holder of the
 * resolved publisher and tenant id; its child futures
 * ({@link CloudEventFuture}, {@link NotificationFuture}) expose the publish
 * surface and resolve by delegating to the interactors.
 *
 * Dependencies are resolved lazily so a missing/empty topic ARN surfaces a
 * {@link WaldeConfigurationError} at resolve time rather than at construction.
 */
export class WaldeCloud extends Future<void, undefined> {
  constructor(
    private readonly publisherResolver: () => WaldeCloudResolved,
  ) {
    super({ parent: undefined as unknown as undefined });
  }

  /**
   * Internal accessor used by the terminal futures to obtain the resolved
   * publisher and tenant id. Throws {@link WaldeConfigurationError} when the
   * topic ARN is missing/empty.
   */
  resolveDependencies(): WaldeCloudResolved {
    return this.publisherResolver();
  }

  /**
   * Raw event primitive: publish one event with an explicit envelope.
   */
  event(envelope: WaldeCloudEventEnvelope): CloudEventFuture {
    return new CloudEventFuture(this, envelope);
  }

  /**
   * Convenience builder for `notification.admin`. Produces a future that
   * collects the title/body, then selects destinations via `.to([...])`.
   */
  notification(params: { title: string; body: string }): NotificationFuture {
    if (!params.title) {
      throw new WaldeConfigurationError('title is required for a notification');
    }
    if (!params.body) {
      throw new WaldeConfigurationError('body is required for a notification');
    }
    return new NotificationFuture(this, params);
  }

  async resolve(): Promise<Result<void, Error>> {
    // WaldeCloud is a builder root: callers resolve one of the terminal
    // futures (`.event(...).emit()` or `.notification(...).to(...).push()`),
    // never the root itself. Returning an explicit error keeps the type
    // contract satisfied without silently no-opping.
    return err(
      new WaldeConfigurationError(
        'WaldeCloud is a builder; call .event(...).emit() or .notification(...).to(...).push() and resolve that future instead.',
      ),
    );
  }
}
