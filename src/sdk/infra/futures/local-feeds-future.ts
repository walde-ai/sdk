import { Future, type Result, err, ok } from '@/std';

import { toWaldeError, type WaldeError } from '@/sdk/domain/errors';
import type {
  ILocalFeedClient,
  LocalFeedListenRequest,
  LocalFeedPublishDocument,
  LocalFeedPublishRequest,
} from '@/sdk/domain/ports/out/local-feed-client';

/** What `localFeeds()` needs: the port `walde dev` serves on, 3001 unless the developer started it elsewhere. */
export interface LocalFeedsParams {
  readonly port?: number;
}

/** What `localFeeds().publish(...)` sends: a feed of the project, its parameters or `null`, and the message. */
export type LocalFeedPublishParams = Omit<LocalFeedPublishRequest, 'port'>;
/** What `localFeeds().listen(...)` listens to, whom it tells, and the signal that ends it. */
export type LocalFeedListenParams = Omit<LocalFeedListenRequest, 'port'>;

/**
 * The feeds of the running `walde dev`, `localFeeds({ port })`:
 * `publish({ feed, params, message })` sends one message to the pages and
 * the terminals that listen, checked as a handler's is, and `listen({ feed,
 * params, ... })` receives every message published to a feed. It is how
 * `walde feed publish` and `walde feed listen` work, and it never reaches a
 * deployed site.
 */
export class LocalFeedsFuture extends Future<LocalFeedsFuture, never> {
  constructor(private readonly port: number, private readonly client: ILocalFeedClient) {
    super({ parent: undefined as never });
  }

  publish(params: LocalFeedPublishParams): LocalFeedPublishFuture {
    return new LocalFeedPublishFuture({ ...params, port: this.port }, this.client);
  }

  listen(params: LocalFeedListenParams): LocalFeedListenFuture {
    return new LocalFeedListenFuture({ ...params, port: this.port }, this.client);
  }

  async resolve(): Promise<Result<LocalFeedsFuture, never>> {
    return ok(this);
  }
}

/** The terminal future of `localFeeds().publish(...)`: the message's identity, and how many listeners it reached. */
export class LocalFeedPublishFuture extends Future<LocalFeedPublishDocument, WaldeError> {
  constructor(private readonly request: LocalFeedPublishRequest, private readonly client: ILocalFeedClient) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<LocalFeedPublishDocument, WaldeError>> {
    try {
      return ok(await this.client.publish(this.request));
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}

/** The terminal future of `localFeeds().listen(...)`. It resolves once the signal ends the listening, or to what ended it before. */
export class LocalFeedListenFuture extends Future<void, WaldeError> {
  constructor(private readonly request: LocalFeedListenRequest, private readonly client: ILocalFeedClient) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<void, WaldeError>> {
    try {
      return ok(await this.client.listen(this.request));
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}
