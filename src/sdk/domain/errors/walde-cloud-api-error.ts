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
 */
export class WaldeCloudApiError extends WaldeError {
  readonly errorId: string | undefined;
  readonly statusCode: number | undefined;
  readonly metadata: Readonly<Record<string, unknown>>;

  constructor(message: string, details: WaldeCloudApiErrorDetails = {}) {
    super(message, { ...details });
    this.name = 'WaldeCloudApiError';
    this.errorId = details.errorId;
    this.statusCode = details.statusCode;
    this.metadata = Object.freeze({ ...(details.metadata ?? {}) });
  }
}
