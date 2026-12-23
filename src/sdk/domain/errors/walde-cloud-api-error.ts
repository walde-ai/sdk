import { WaldeError } from './walde-error';

/** The structured fields of a failed Cloud API call. */
export interface WaldeCloudApiErrorDetails {
  /** The task error id (`metadata.errorId`) of a `500`, when the envelope carries one. */
  readonly errorId?: string;
  /** The HTTP status of the answer, when the call got one. */
  readonly statusCode?: number;
  /** Every member of the envelope's `metadata`, `error` and `errorId` included; `{}` without an envelope. */
  readonly metadata?: Readonly<Record<string, unknown>>;
}

/**
 * The failure of one `walde.cloud().api().<name>(input)` call, as
 * `resolveDetailed()` answers it. `message` is the string `resolve()` answers
 * (`metadata.error` when the task framed one), and the envelope's structured
 * members stay next to it: `errorId` to quote or look up with
 * `walde cloud error <id>`, `statusCode`, and the whole `metadata`.
 *
 * A call that got no answer has a `cause` instead. It is a `WaldeNetworkError`
 * when the network failed, whether the call itself did or what it needs first:
 * the user pools manifest, or the refresh of an expiring token. In those two
 * cases the SDK does not send the call, because without its token a signed-in
 * person would look signed out.
 */
export class WaldeCloudApiError extends WaldeError {
  readonly errorId: string | undefined;
  /**
   * `metadata.code` of a `500` when it is a string: `misconfigured` when the
   * task cannot run as deployed (for example a required environment entry
   * without a value), `internal` when its handler failed.
   */
  readonly code: string | undefined;
  readonly statusCode: number | undefined;
  readonly metadata: Readonly<Record<string, unknown>>;
  /** Why the call got no answer the SDK can read; `undefined` when it got one, whatever its status. */
  readonly cause: WaldeError | undefined;

  constructor(message: string, details: WaldeCloudApiErrorDetails = {}, cause?: WaldeError) {
    super(message, { ...details });
    this.name = 'WaldeCloudApiError';
    this.errorId = details.errorId;
    const code = details.metadata?.code;
    this.code = typeof code === 'string' ? code : undefined;
    this.statusCode = details.statusCode;
    this.metadata = Object.freeze({ ...(details.metadata ?? {}) });
    this.cause = cause;
  }
}
