import { randomUUID } from 'crypto';

import { Future, err } from '@/std';
import type { Result } from '@/std';
import { WaldeCloudEvent } from '@/sdk/domain/entities/walde-cloud-event';
import type { ApplicationEventData, NotificationData } from '@/sdk/domain/entities/walde-cloud-event';
import type { EventPayloadRead } from '@/sdk/domain/entities/walde-event';
import type { WaldeEventDefinition } from '@/sdk/domain/entities/walde-event';
import { readEventPayload } from '@/sdk/domain/entities/walde-event';
import type { ITaskEvents } from '@/sdk/domain/entities/task-context';
import { plainIssues } from '@/sdk/domain/entities/input-issues';
import { WaldeConfigurationError, WaldeValidationError } from '@/sdk/domain/errors';
import { EmitEvent } from '@/sdk/domain/interactors/cloud/emit-event';
import type { WaldeCloudRelay } from './walde-cloud-future';

export interface CloudEventParams {
  envelope: WaldeCloudEventEnvelopeShape;
}

interface WaldeCloudEventEnvelopeShape {
  version: string;
  op: string;
  target: string;
  data: NotificationData | ApplicationEventData;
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

/**
 * The application events of the site, as `WaldeCloud.events()` answers
 * them. `emit` reads the payload against the definition's schema when it
 * is called: a refusal throws `WaldeValidationError` at once, naming the
 * event and its issues, and what it accepts is the parsed payload the
 * envelope carries.
 */
export class WaldeCloudEvents implements ITaskEvents {
  constructor(private readonly relay: WaldeCloudRelay) {}

  emit<TPayload>(definition: WaldeEventDefinition<TPayload>, payload: TPayload): EventEmitFuture {
    const read: EventPayloadRead = readEventPayload(definition as WaldeEventDefinition<unknown>, payload);
    if (!read.ok) {
      throw new WaldeValidationError(read.message, {
        eventName: definition.name,
        issues: plainIssues(read.issues),
      });
    }
    return new EventEmitFuture(this.relay, definition as WaldeEventDefinition<unknown>, read.data);
  }
}

/**
 * Terminal future of `cloud.events().emit(definition, payload)`. Resolves
 * by building the envelope of the publication — the event's name as `op`,
 * the site as its target, the payload as `data`, a fresh id, the current
 * instant and what publishes it — and handing it to the {@link EmitEvent}
 * interactor, the port the notification chain uses. The answer says whether
 * the site's topic accepted the event and nothing about its subscribers.
 */
export class EventEmitFuture extends Future<void, WaldeCloudRelay> {
  constructor(
    parent: WaldeCloudRelay,
    private readonly definition: WaldeEventDefinition<unknown>,
    private readonly payload: ApplicationEventData,
  ) {
    super({ parent });
  }

  async resolve(): Promise<Result<void, Error>> {
    try {
      const resolved = this.parent.resolveDependencies();
      if (resolved.siteId === undefined || resolved.siteId.trim() === '') {
        return err(
          new WaldeConfigurationError(
            'WALDE_SITE_ID is not configured. MakeWaldeCloud requires a site id to publish an application event.',
            { hint: 'The deploy path injects WALDE_SITE_ID into every user Cloud Lambda.' },
          ),
        );
      }
      const event = WaldeCloudEvent.forApplication({
        siteId: resolved.siteId,
        name: this.definition.name,
        data: this.payload,
        id: randomUUID(),
        time: new Date().toISOString(),
        source: resolved.source,
      });
      const emitEvent = new EmitEvent(resolved.publisher);
      return await emitEvent.execute(event);
    } catch (error) {
      return err(error instanceof Error ? error : new Error(String(error)));
    }
  }
}
