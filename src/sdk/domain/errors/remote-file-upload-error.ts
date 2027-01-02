import { WaldeLocalError } from './walde-local-error';

/**
 * What to do about a file that the storage did not take: send it again as it
 * is, send it again with new credentials, or give up.
 */
export type RemoteFileUploadRemedy = 'send-again' | 'renew-credentials' | 'none';

export interface RemoteFileUploadErrorParams {
  readonly message: string;
  readonly cause: Error;
  readonly filePath: string;
  readonly remedy: RemoteFileUploadRemedy;
  readonly isUnanswered: boolean;
}

/** The storage did not take one file. Internal: a caller of the SDK gets a `WaldeUploadError`. */
export class RemoteFileUploadError extends WaldeLocalError {
  public readonly remedy: RemoteFileUploadRemedy;
  /** Whether an answer may have been lost, so that nothing tells whether the storage holds the file now. */
  public readonly isUnanswered: boolean;

  constructor({ message, cause, filePath, remedy, isUnanswered }: RemoteFileUploadErrorParams) {
    super(message, cause, { filePath });
    this.remedy = remedy;
    this.isUnanswered = isUnanswered;
  }
}
