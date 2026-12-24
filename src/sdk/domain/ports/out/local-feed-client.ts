import type { FeedParams } from '@/sdk/domain/entities/feed-address';

export interface LocalFeedPublishRequest {
  readonly feed: string;
  /** The parameters of the stream, or `null` for a feed without any. */
  readonly params: Readonly<Record<string, unknown>> | null;
  readonly message: Readonly<Record<string, unknown>>;
  /** The port `walde dev` serves on. */
  readonly port: number;
}

/** What one local publication came to: the message's identity, and how many listeners it reached. */
export interface LocalFeedPublishDocument {
  readonly id: string;
  readonly publishedAt: string;
  readonly subscriptions: number;
}

/** One message a local listener received. */
export interface LocalFeedMessageDocument {
  readonly id: string;
  readonly publishedAt: string;
  readonly params: FeedParams;
  readonly message: Readonly<Record<string, unknown>>;
}

export interface LocalFeedListenRequest {
  readonly feed: string;
  /** The one stream to listen to, or `null` for every stream of the feed. */
  readonly params: Readonly<Record<string, unknown>> | null;
  readonly port: number;
  /** Called once, when messages start to arrive. */
  readonly onListening: () => void;
  readonly onMessage: (message: LocalFeedMessageDocument) => void;
  /** Ends the listening. */
  readonly signal: AbortSignal;
}

/** The feeds of the running `walde dev`, from a terminal or a script. It never reaches a deployed site. */
export interface ILocalFeedClient {
  /**
   * Publishes one message. Throws `WaldeConfigurationError` when `walde dev`
   * is not running, `WaldeValidationError` for an unknown feed and a value
   * the feed refuses, and `WaldeUnexpectedError` for any other answer.
   */
  publish(request: LocalFeedPublishRequest): Promise<LocalFeedPublishDocument>;
  /** Listens until the signal ends it. Throws as `publish` does, and `WaldeConfigurationError` when `walde dev` stops. */
  listen(request: LocalFeedListenRequest): Promise<void>;
}
