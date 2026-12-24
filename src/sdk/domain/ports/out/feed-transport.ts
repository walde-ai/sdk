/** Where a site's feeds are served, as its public manifest names it. */
export interface FeedEndpoint {
  readonly httpHost: string;
  readonly realtimeUrl: string;
}

export interface FeedConnectRequest {
  readonly endpoint: FeedEndpoint;
  /** The caller, as the gate reads it. */
  readonly token: string;
  /**
   * Called at most once, when an accepted connection ends without `close()`:
   * the other side closed it, or it fell silent.
   */
  readonly onLost: () => void;
}

/**
 * How a subscription was answered. `refused` is the gate's refusal, or what
 * cannot be told from it; every other failure is `failed`.
 */
export type FeedSubscribeAnswer = 'accepted' | 'refused' | 'failed';

export interface FeedSubscribeRequest {
  readonly path: string;
  readonly token: string;
  /** Called with the text of each event, from the moment the subscription is accepted. */
  readonly onEvent: (text: string) => void;
}

export interface FeedTransportSubscription {
  /** Always settles: a connection that ends answers `failed`. */
  readonly answer: Promise<FeedSubscribeAnswer>;
  /** Stop listening. No event is delivered afterwards. */
  cancel(): void;
}

/** One realtime connection of a page. */
export interface IFeedTransport {
  /** Whether the connection was accepted. Always settles. */
  readonly opened: Promise<boolean>;
  subscribe(request: FeedSubscribeRequest): FeedTransportSubscription;
  close(): void;
}

export interface IFeedTransportFactory {
  /** Whether this runtime can open a connection at all. */
  isSupported(): boolean;
  connect(request: FeedConnectRequest): IFeedTransport;
}
