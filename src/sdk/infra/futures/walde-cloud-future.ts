import { Future, Option, err } from '@/std';
import type { Result } from '@/std';
import { IEventPublisher } from '@/sdk/domain/ports/out/event-publisher';
import { WaldeCloudEventEnvelope } from '@/sdk/domain/entities/walde-cloud-event';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import type { IConfigurationSource } from '@/sdk/domain/ports/out/configuration-source';
import { CloudEventFuture } from './cloud-event-future';
import { NotificationFuture } from './notification-future';

export interface WaldeCloudResolved {
  publisher: IEventPublisher;
  tenantId: string;
}

/**
 * Backend relay client returned by `MakeWaldeCloud()` from `@walde.ai/sdk/node`.
 * Emits events and notifications (which require no grant) and exposes the
 * imperative configuration accessors (`load`, `variable`, `secret`).
 *
 * Stores and other granted resources are reached inside handlers through
 * `this.cloud()` instead.
 */
export class WaldeCloudRelay extends Future<void, undefined> {
  constructor(
    private readonly publisherResolver: () => WaldeCloudResolved,
    private readonly configurationSourceResolver: () => IConfigurationSource,
  ) {
    super({ parent: undefined as unknown as undefined });
  }

  resolveDependencies(): WaldeCloudResolved {
    return this.publisherResolver();
  }

  event(envelope: WaldeCloudEventEnvelope): CloudEventFuture {
    return new CloudEventFuture(this, envelope);
  }

  notification(params: { title: string; body: string }): NotificationFuture {
    if (!params.title) {
      throw new WaldeConfigurationError('title is required for a notification');
    }
    if (!params.body) {
      throw new WaldeConfigurationError('body is required for a notification');
    }
    return new NotificationFuture(this, params);
  }

  /**
   * Preloads the site's secret encryption keys from Parameter Store (or no-ops
   * under `walde dev`) so subsequent synchronous `secret(name)` calls succeed.
   */
  async load(): Promise<void> {
    await this.configurationSourceResolver().loadSiteKeys();
  }

  /**
   * Reads one configured plain variable synchronously. Returns `none()` when
   * no value is injected for that name.
   */
  variable(name: string): Option<string> {
    return this.configurationSourceResolver().readVariable(name);
  }

  /**
   * Reads one configured secret synchronously. Throws `WaldeConfigurationError`
   * if `load()` has not resolved yet, and returns `none()` when no value is
   * injected for that name.
   */
  secret(name: string): Option<string> {
    return this.configurationSourceResolver().readSecret(name);
  }

  async resolve(): Promise<Result<void, Error>> {
    return err(
      new WaldeConfigurationError(
        'WaldeCloudRelay is a builder; call .event(...).emit() or .notification(...).to(...).push() and resolve that future instead.',
      ),
    );
  }
}
