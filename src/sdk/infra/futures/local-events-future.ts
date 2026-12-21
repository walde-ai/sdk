import { Future, type Result, err, ok } from '@/std';

import type { LocalEventDispatchDocument } from '@/sdk/domain/entities/trigger-run';
import { toWaldeError, type WaldeError } from '@/sdk/domain/errors';
import type { ILocalEventPublisher, LocalEventPublishRequest } from '@/sdk/domain/ports/out/local-event-publisher';
import { LOCAL_DEV_SERVER_PORT } from '@/sdk/infra/adapters/local-trigger-http-client';

/** What `localEvents()` needs: the port `walde dev` serves on, 3001 unless the developer started it elsewhere. */
export interface LocalEventsParams {
  readonly port?: number;
}

/** What `localEvents().emit(...)` publishes: an event of the workspace and the payload of its publication. */
export type LocalEventEmitRequest = Omit<LocalEventPublishRequest, 'port'>;

/**
 * The local event chain of the workspace, `localEvents({ port })`:
 * `emit({ name, data }).resolve()` publishes an application event to the
 * running `walde dev`, which delivers it to every task of the workspace
 * that subscribes to the name, as a deployed site delivers it through its
 * queues, and answers one delivery per task with its outcome. It is how
 * `walde event emit` publishes from a terminal.
 */
export class LocalEventsFuture extends Future<LocalEventsFuture, never> {
  constructor(private readonly params: LocalEventsParams, private readonly publisher: ILocalEventPublisher) {
    super({ parent: undefined as never });
  }

  /** Publishes the event of the workspace under the name; `data` is its payload. */
  emit(request: LocalEventEmitRequest): LocalEventEmitFuture {
    return new LocalEventEmitFuture({ ...request, port: this.params.port ?? LOCAL_DEV_SERVER_PORT }, this.publisher);
  }

  async resolve(): Promise<Result<LocalEventsFuture, never>> {
    return ok(this);
  }
}

/** The terminal future of `localEvents().emit(...)`: one publication, one delivery per subscribed task. */
export class LocalEventEmitFuture extends Future<LocalEventDispatchDocument, WaldeError> {
  constructor(private readonly request: LocalEventPublishRequest, private readonly publisher: ILocalEventPublisher) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<LocalEventDispatchDocument, WaldeError>> {
    try {
      return ok(await this.publisher.publish(this.request));
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}
