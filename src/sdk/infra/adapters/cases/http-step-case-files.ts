import type { OpenedCaseFile, StartedCaseUpload } from '@/sdk/domain/entities/case/walde-case-file';
import type { TaskCaseFile } from '@/sdk/domain/entities/task-case';
import { thrownText, toError } from '@/sdk/domain/entities/thrown-error';
import { WaldeCaseError, WaldeSystemError } from '@/sdk/domain/errors';
import type {
  IStepCaseFiles,
  IStepCaseFilesFactory,
  StepCaseFilesAccess,
  StepCaseFileUpload,
  UploadedStepCaseFile,
} from '@/sdk/domain/ports/out/step-case-files';

import { CaseFileStorage, EndedTargetError, FailedTryError, repeatFailedTries, type StorageAnswer } from './case-file-storage';
import { caseErrorIn } from './case-refusal';

/** One second more than the platform takes at most to answer. */
const ROUTE_TIMEOUT_MS = 30_000;
const TOO_MANY_REQUESTS = 429;

export interface HttpStepCaseFilesDependencies {
  readonly fetchImpl: typeof fetch;
  /** Rejects when the signal fires. */
  readonly pause: (ms: number, signal: AbortSignal) => Promise<void>;
}

interface Attempt extends HttpStepCaseFilesDependencies {
  readonly access: StepCaseFilesAccess;
  readonly signal: AbortSignal;
}

/**
 * The files of a step's case over HTTP. The platform answers a target for
 * each file, and the bytes go between the task and S3. Each request has
 * three tries, and a target that S3 refuses is asked for once more. No error
 * names an address or the token, because a task logs its errors.
 */
export class HttpStepCaseFiles implements IStepCaseFiles {
  private readonly storage: CaseFileStorage;

  constructor(private readonly attempt: Attempt) {
    this.storage = new CaseFileStorage(attempt);
  }

  async upload({ name, contentType, sizeBytes, sha256, body }: StepCaseFileUpload): Promise<UploadedStepCaseFile> {
    return await this.reported(`The file "${name}" could not be uploaded`, async () => {
      const started = (await this.ask({ op: 'start-upload', name, contentType, size: sizeBytes, sha256 })) as StartedCaseUpload;
      if (started.kind === 'attached') {
        return { kind: 'attached', fileId: started.file.id };
      }
      const { url, fields } = started.target;
      await this.storage.upload({ url, fields, file: new Blob([body as Uint8Array<ArrayBuffer>], { type: contentType }) });
      return { kind: 'uploaded', fileId: started.fileId };
    });
  }

  async open(fileId: string): Promise<TaskCaseFile> {
    return await this.reported('The file of the case could not be read', async () => {
      const { file, target } = (await this.ask({ op: 'open', fileId })) as OpenedCaseFile;
      const { id, name, contentType, sizeBytes } = file;
      const content = await this.storage.download(target.url);
      return { id, name, contentType, sizeBytes, body: new Uint8Array(content) };
    });
  }

  /** Does the work, once more when its target has ended, and names what failed. */
  private async reported<T>(failure: string, work: () => Promise<T>): Promise<T> {
    try {
      try {
        return await work();
      } catch (error) {
        if (error instanceof EndedTargetError) {
          return await work();
        }
        throw error;
      }
    } catch (error) {
      if (error instanceof WaldeCaseError) {
        throw error;
      }
      if (this.attempt.signal.aborted) {
        throw new WaldeSystemError(`${failure}: the time of the run was over.`, toError(this.attempt.signal.reason));
      }
      throw new WaldeSystemError(`${failure}: ${thrownText(error)}.`, toError(error));
    }
  }

  /** The `payload` that the route answers. */
  private async ask(request: Readonly<Record<string, unknown>>): Promise<unknown> {
    const { url, token } = this.attempt.access;
    return await repeatFailedTries(this.attempt, async () => {
      const { status, content } = await this.send(url, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(request),
      });
      if (status === TOO_MANY_REQUESTS || status >= 500) {
        throw new FailedTryError(`Walde answered ${status}`);
      }
      const answer = membersIn(content);
      if (status === 200 && answer.payload !== undefined) {
        return answer.payload;
      }
      const refusal = typeof answer.message === 'string' ? caseErrorIn(answer.message, { status }) : null;
      throw refusal ?? new Error(`Walde answered ${status}`);
    });
  }

  /** An error of `fetch` can name the address, so it does not get into another error. */
  private async send(url: string, init: RequestInit): Promise<StorageAnswer> {
    const signal = AbortSignal.any([this.attempt.signal, AbortSignal.timeout(ROUTE_TIMEOUT_MS)]);
    try {
      const response = await this.attempt.fetchImpl(url, { ...init, signal });
      return { status: response.status, content: Buffer.from(await response.arrayBuffer()) };
    } catch {
      throw new FailedTryError('Walde did not answer');
    }
  }
}

export class HttpStepCaseFilesFactory implements IStepCaseFilesFactory {
  constructor(private readonly deps: HttpStepCaseFilesDependencies) {}

  create(params: { readonly access: StepCaseFilesAccess; readonly signal: AbortSignal }): IStepCaseFiles {
    return new HttpStepCaseFiles({ ...this.deps, ...params });
  }
}

function membersIn(content: Buffer): Readonly<Record<string, unknown>> {
  try {
    const value: unknown = JSON.parse(content.toString('utf8'));
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
