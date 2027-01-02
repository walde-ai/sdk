/** What a device shows notifications about. */
export interface PushEvents {
  /** An agent asks a person something. */
  readonly question: boolean;
  readonly deploymentFailed: boolean;
  /** The connection of a project with GitHub needs a person. */
  readonly gitHubAttention: boolean;
}

/** What a browser made for the messages of Walde: `PushSubscription.toJSON()`, with its two keys beside the address. */
export interface PushSubscriptionInput {
  readonly endpoint: string;
  readonly p256dh: string;
  readonly auth: string;
}

/** One device of the caller, as `GET /v1/push-devices/{deviceId}` answers it. */
export interface PushDevice {
  /** The `applicationServerKey` to subscribe with, in base64url. It never changes in an environment. */
  readonly publicKey: string;
  /** Whether the device gets notifications. */
  readonly registered: boolean;
  /** What the person chose, or everything for a device that is not registered. */
  readonly events: PushEvents;
  /**
   * The events that this environment sends: offer a person these. A choice in `events` for any other is kept,
   * so pass it on in `put` as it came.
   */
  readonly availableEvents: readonly (keyof PushEvents)[];
}

/** The input of `pushDevices().put(…)`. */
export interface PushDeviceInput {
  readonly deviceId: string;
  readonly subscription: PushSubscriptionInput;
  readonly events: PushEvents;
}
