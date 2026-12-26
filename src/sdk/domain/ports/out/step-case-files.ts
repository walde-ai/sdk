import type { CheckedStepFile } from '@/sdk/domain/entities/case/step-post-rules';
import type { TaskCaseFile } from '@/sdk/domain/entities/task-case';

export interface StepCaseFileUpload extends CheckedStepFile {
  readonly body: Uint8Array;
  /** The hash of `body` in lowercase hex. With the name and the content type it decides the id of the file. */
  readonly sha256: string;
}

export interface UploadedStepCaseFile {
  /** `attached` when an earlier attempt of the step has put the same file on the case. */
  readonly kind: 'uploaded' | 'attached';
  readonly fileId: string;
}

/**
 * The files of the case that a step works on. A refusal of the platform is a
 * `WaldeCaseError`, and a platform or storage that could not be reached a
 * `WaldeSystemError`. Neither names an address or the credential.
 */
export interface IStepCaseFiles {
  /** Uploads a file. It is on the case once the attempt ends with a post that names it. */
  upload(file: StepCaseFileUpload): Promise<UploadedStepCaseFile>;
  open(fileId: string): Promise<TaskCaseFile>;
}

/** Where a step asks for the files of its case, and the credential that opens them while its attempt works. */
export interface StepCaseFilesAccess {
  readonly url: string;
  readonly token: string;
}

export interface IStepCaseFilesFactory {
  /** For one attempt. Its transfers end when the signal fires. */
  create(params: { readonly access: StepCaseFilesAccess; readonly signal: AbortSignal }): IStepCaseFiles;
}
