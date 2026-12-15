import { Future, err } from '@/std';
import type { Result } from '@/std';
import { WaldeCloudEvent } from '@/sdk/domain/entities/walde-cloud-event';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import { EmitEvent } from '@/sdk/domain/interactors/cloud/emit-event';
import type { WaldeCloudRelay } from './walde-cloud-future';

export interface CloudEventParams {
  envelope: WaldeCloudEventEnvelopeShape;
}

interface WaldeCloudEventEnvelopeShape {
  version: string;
  op: string;
  target: string;
  data: { title: string; body: string };
}

/**
 * Future produced by `WaldeCloud.event(...)`. It is an intermediate builder:
 * `.emit()` produces the terminal {@link CloudEventEmitFuture}.
 */
export class CloudEventFuture extends Future<void, WaldeCloudRelay> {
  constructor(parent: WaldeCloudRelay, private readonly envelope: WaldeCloudEventEnvelopeShape) {
    super({ parent });
  }

  emit(): CloudEventEmitFuture {
    return new CloudEventEmitFuture(this.parent, this.envelope);
  }

  getParams(): WaldeCloudEventEnvelopeShape {
    return this.envelope;
  }

  async resolve(): Promise<Result<void, Error>> {
    return err(
      new WaldeConfigurationError('Call .event(...).emit().resolve() to publish an event.'),
    );
  }
}

/**
 * Terminal future for `cloud.event(...).emit()`. Holds the envelope and
 * resolves by handing a {@link WaldeCloudEvent} to the {@link EmitEvent}
 * interactor.
 */
export class CloudEventEmitFuture extends Future<void, WaldeCloudRelay> {
  constructor(parent: WaldeCloudRelay, private readonly envelope: WaldeCloudEventEnvelopeShape) {
    super({ parent });
  }

  async resolve(): Promise<Result<void, Error>> {
    try {
      const resolved = this.parent.resolveDependencies();
      const event = new WaldeCloudEvent(this.envelope);
      const emitEvent = new EmitEvent(resolved.publisher);
      return await emitEvent.execute(event);
    } catch (error) {
      return err(error instanceof Error ? error : new Error(String(error)));
    }
  }
}
