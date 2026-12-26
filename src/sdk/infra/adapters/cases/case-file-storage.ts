import { UNKNOWN_KEY_PAUSES_MS, UnknownKeyError, isUnknownKeyAnswer } from '@/sdk/infra/adapters/unknown-storage-key';

/** The pauses between the three tries of a request. */
const PAUSES_MS: readonly number[] = [500, 1_500];
/** 100 MiB at 3 MBit a second. */
const TRANSFER_TIMEOUT_MS = 300_000;

/** Walde or the storage did not do its part this time. */
export class FailedTryError extends Error {}

/** S3 no longer takes a target. It answers the same for one that expired and one whose key has ended. */
export class EndedTargetError extends Error {}

export interface StorageAnswer {
  readonly status: number;
  readonly content: Buffer;
}

export interface CaseFileStorageDependencies {
  readonly fetchImpl: typeof fetch;
  /** Rejects when the signal fires. */
  readonly pause: (ms: number, signal: AbortSignal) => Promise<void>;
  /** Ends every transfer. */
  readonly signal: AbortSignal;
}

export interface CaseFileForm {
  readonly url: string;
  readonly fields: Readonly<Record<string, string>>;
  readonly file: Blob;
}

/** Does the work again after a failed try, as long as there are pauses left. */
export async function repeatFailedTries<T>(
  { pause, signal }: Pick<CaseFileStorageDependencies, 'pause' | 'signal'>,
  work: () => Promise<T>,
): Promise<T> {
  const pauses = PAUSES_MS.values();
  const unknownKeyPauses = UNKNOWN_KEY_PAUSES_MS.values();
  for (;;) {
    try {
      return await work();
    } catch (error) {
      const next = error instanceof UnknownKeyError
        ? unknownKeyPauses.next()
        : error instanceof FailedTryError ? pauses.next() : null;
      if (next === null || next.done === true || signal.aborted) {
        throw error;
      }
      await pause(next.value, signal);
    }
  }
}

/**
 * The bytes of the files of cases, between a task and S3. Each transfer has
 * three tries. No error names an address, because a task logs its errors.
 */
export class CaseFileStorage {
  constructor(private readonly dependencies: CaseFileStorageDependencies) {}

  /** @throws EndedTargetError when S3 no longer takes the target */
  async upload({ url, fields, file }: CaseFileForm): Promise<void> {
    await this.transfer(url, () => ({ method: 'POST', body: formOf(fields, file) }));
  }

  /** @throws EndedTargetError when S3 no longer takes the target */
  async download(url: string): Promise<Buffer> {
    return await this.transfer(url, () => ({ method: 'GET' }));
  }

  private async transfer(url: string, request: () => RequestInit): Promise<Buffer> {
    return await repeatFailedTries(this.dependencies, async () => {
      const { status, content } = await this.send(url, request());
      if (status >= 200 && status < 300) {
        return content;
      }
      if (isUnknownKeyAnswer({ status, content })) {
        throw new UnknownKeyError();
      }
      if (status === 403) {
        throw new EndedTargetError('the storage no longer took the address');
      }
      throw new FailedTryError(`the storage answered ${status}`);
    });
  }

  /** An error of `fetch` can name the address, so it does not get into another error. */
  private async send(url: string, init: RequestInit): Promise<StorageAnswer> {
    const signal = AbortSignal.any([this.dependencies.signal, AbortSignal.timeout(TRANSFER_TIMEOUT_MS)]);
    try {
      const response = await this.dependencies.fetchImpl(url, { ...init, signal });
      return { status: response.status, content: Buffer.from(await response.arrayBuffer()) };
    } catch {
      throw new FailedTryError('the storage did not answer');
    }
  }
}

/** S3 ignores every field after the file. */
function formOf(fields: Readonly<Record<string, string>>, file: Blob): FormData {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) {
    form.append(name, value);
  }
  form.append('file', file);
  return form;
}
