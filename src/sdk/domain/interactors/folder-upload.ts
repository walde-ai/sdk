import type { File, UiUploadCredentials } from '@/sdk/domain/entities';
import type { WaldeError, WaldeUploadFailure } from '@/sdk/domain/errors';
import { RemoteFileUploadError } from '@/sdk/domain/errors/remote-file-upload-error';
import type { RemoteFilesRepo } from '@/sdk/domain/ports/out/remote-files-repo';

/** The pauses before files are sent again; one more round without any arrival ends the upload. */
export const UPLOAD_RETRY_DELAYS_MS: readonly number[] = [500, 1_000, 2_000, 4_000];

/** After this many failures in a row the storage is taken as away, and the files left wait for the next round. */
const FAILURES_THAT_END_A_ROUND = 3;

export type UploadProgress = (current: number, total: number, filePath: string, success: boolean, error?: Error) => void;

export interface FolderUploadParams {
  readonly total: number;
  readonly remoteFilesRepo: Pick<RemoteFilesRepo, 'uploadFile'>;
  readonly credentials: UiUploadCredentials;
  readonly renewCredentials: () => Promise<UiUploadCredentials>;
  readonly onProgress?: UploadProgress;
}

/** After this time without an arrival a failure ends the upload, because a silent storage makes every attempt long. */
const PATIENCE_WITHOUT_ARRIVAL_MS = 300_000;

interface UnsettledFile {
  readonly file: File;
  /** Why the file did not arrive; `null` when it was not sent yet. */
  readonly error: Error | null;
}

interface Attempt {
  readonly error: Error | null;
  readonly isWorthRepeating: boolean;
}

/**
 * Sends the files of a folder one by one and keeps what became of each.
 *
 * A failure that may pass is sent again after a pause. The pauses belong to
 * the whole upload, not to a file, so a storage that is away ends a large
 * upload soon. They start over whenever a file arrived.
 */
export class FolderUpload {
  readonly arrived: string[] = [];
  readonly failures: WaldeUploadFailure[] = [];
  readonly heldBack: string[] = [];
  /** The files of which a write got no answer: one that is not in `arrived` may still be stored. */
  readonly unanswered = new Set<string>();
  private credentials: UiUploadCredentials | null;
  private refusedRenewal: Error | null = null;
  private lastArrivalAt = Date.now();

  constructor(private readonly params: FolderUploadParams) {
    this.credentials = params.credentials;
  }

  /** Sends the files; each one ends in `arrived` or in `failures`, or in `heldBack` when it was never sent. */
  async send(files: readonly File[]): Promise<void> {
    let waiting: readonly UnsettledFile[] = files.map((file) => ({ file, error: null }));
    let idleRounds = 0;
    while (waiting.length > 0) {
      const arrivedBefore = this.arrived.length;
      waiting = await this.sendRound(waiting);
      if (this.arrived.length > arrivedBefore) {
        idleRounds = 0;
      }
      const pauseMs = UPLOAD_RETRY_DELAYS_MS[idleRounds];
      if (pauseMs === undefined || this.isOutOfPatience()) {
        this.giveUp(waiting);
        return;
      }
      if (waiting.length > 0) {
        await new Promise((resolve) => setTimeout(resolve, pauseMs));
      }
      idleRounds += 1;
    }
  }

  /** Records files as not sent, because others failed. */
  holdBack(files: readonly File[]): void {
    for (const file of files) {
      this.heldBack.push(file.path);
      this.report(file, new Error('Not sent, because other files could not be uploaded'));
    }
  }

  private giveUp(unsettled: readonly UnsettledFile[]): void {
    for (const { file, error } of unsettled) {
      if (error !== null) {
        this.settle(file, error);
      }
    }
    this.holdBack(unsettled.filter(({ error }) => error === null).map(({ file }) => file));
  }

  private isOutOfPatience(): boolean {
    return Date.now() - this.lastArrivalAt > PATIENCE_WITHOUT_ARRIVAL_MS;
  }

  /** Sends each file once; answers those to send again, the ones not tried in this round first. */
  private async sendRound(files: readonly UnsettledFile[]): Promise<UnsettledFile[]> {
    const failed: UnsettledFile[] = [];
    let failuresInARow = 0;
    for (const [index, { file }] of files.entries()) {
      const { error, isWorthRepeating } = await this.sendOnce(file);
      if (!isWorthRepeating) {
        failuresInARow = 0;
        this.settle(file, error);
        continue;
      }
      failed.push({ file, error });
      failuresInARow += 1;
      if (failuresInARow === FAILURES_THAT_END_A_ROUND || this.isOutOfPatience()) {
        return [...files.slice(index + 1), ...failed];
      }
    }
    return failed;
  }

  private async sendOnce(file: File): Promise<Attempt> {
    let credentials: UiUploadCredentials;
    try {
      credentials = await this.validCredentials();
    } catch (error) {
      return { error: toError(error), isWorthRepeating: this.refusedRenewal === null };
    }
    try {
      await this.params.remoteFilesRepo.uploadFile(file, credentials);
      return { error: null, isWorthRepeating: false };
    } catch (error) {
      if (!(error instanceof RemoteFileUploadError)) {
        return { error: toError(error), isWorthRepeating: false };
      }
      if (error.isUnanswered) {
        this.unanswered.add(file.path);
      }
      if (error.remedy === 'renew-credentials') {
        this.credentials = null;
      }
      return { error, isWorthRepeating: error.remedy !== 'none' };
    }
  }

  /**
   * The credentials last a quarter of an hour, which a large folder can
   * outlast. A renewal that the API refuses is not asked for again; any other
   * failure of it is repeated like that of a file.
   */
  private async validCredentials(): Promise<UiUploadCredentials> {
    if (this.credentials !== null && !this.credentials.isExpired()) {
      return this.credentials;
    }
    if (this.refusedRenewal !== null) {
      throw this.refusedRenewal;
    }
    try {
      this.credentials = await this.params.renewCredentials();
      return this.credentials;
    } catch (error) {
      if (isRefusal(error)) {
        this.refusedRenewal = toError(error);
      }
      throw error;
    }
  }

  private settle(file: File, error: Error | null): void {
    if (error === null) {
      this.lastArrivalAt = Date.now();
      this.arrived.push(file.path);
    } else {
      this.failures.push({ path: file.path, error });
    }
    this.report(file, error);
  }

  private report(file: File, error: Error | null): void {
    const current = this.arrived.length + this.failures.length + this.heldBack.length;
    if (error === null) {
      this.params.onProgress?.(current, this.params.total, file.path, true);
    } else {
      this.params.onProgress?.(current, this.params.total, file.path, false, error);
    }
  }
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

/** Whether the API answered with a 4xx, on the error itself or on one of its causes. A 429 only asks for patience. */
function isRefusal(error: unknown): boolean {
  for (let current = error; current instanceof Error; current = current.cause) {
    const status = (current as WaldeError).details?.statusCode;
    if (typeof status === 'number') {
      return status >= 400 && status < 500 && status !== 429;
    }
  }
  return false;
}
