import { WaldeLocalError } from './walde-local-error';

export interface WaldeUploadFailure {
  /** The file's path below the uploaded folder. */
  readonly path: string;
  readonly error: Error;
}

export interface WaldeUploadErrorParams {
  /** What was uploaded, as a plural, such as `UI files`. */
  readonly noun: string;
  readonly total: number;
  readonly failures: readonly [WaldeUploadFailure, ...WaldeUploadFailure[]];
  readonly heldBack: readonly string[];
  /** One or more sentences on what the site shows now. */
  readonly siteState: string;
}

/**
 * Files of a folder did not reach the site. The message says what the site
 * shows now before it names the files, so a reader that cuts a long message
 * keeps the first.
 */
export class WaldeUploadError extends WaldeLocalError {
  /** The files that could not be uploaded, each with its error. */
  public readonly failures: readonly WaldeUploadFailure[];
  /** The files that were not sent, because others had failed. */
  public readonly heldBack: readonly string[];
  /** What the site shows after this upload. */
  public readonly siteState: string;

  constructor({ noun, total, failures, heldBack, siteState }: WaldeUploadErrorParams) {
    const sentences = [
      `${failures.length} of ${total} ${noun} could not be uploaded.`,
      siteState,
      `Not uploaded: ${renderFailures(failures)}.`,
      ...(heldBack.length > 0 ? [`Not sent because of that: ${heldBack.join(', ')}.`] : []),
    ];
    super(sentences.join(' '), failures[0].error, { failed: failures.map(({ path }) => path), heldBack });
    this.name = 'WaldeUploadError';
    this.failures = failures;
    this.heldBack = heldBack;
    this.siteState = siteState;
  }
}

/** Every file by name, and a reason that several share only once. */
function renderFailures(failures: readonly WaldeUploadFailure[]): string {
  const pathsByReason = new Map<string, string[]>();
  for (const { path, error } of failures) {
    const reason = rootMessage(error);
    pathsByReason.set(reason, [...(pathsByReason.get(reason) ?? []), path]);
  }
  return [...pathsByReason].map(([reason, paths]) => `${paths.join(', ')} (${reason})`).join('; ');
}

/**
 * The message of the innermost cause: `Access Denied` says more than `Failed
 * to upload to S3`. A cause without a message, as Node gives a refused
 * connection, shows its code, such as `ECONNREFUSED`.
 */
function rootMessage(error: Error): string {
  let reason = '';
  for (let current: unknown = error; current instanceof Error; current = current.cause) {
    const { code } = current as { code?: unknown };
    reason = current.message || (typeof code === 'string' ? code : '') || reason;
  }
  return (reason || error.name).replace(/\.$/, '');
}
