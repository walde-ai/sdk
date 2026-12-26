import { WaldeSystemError } from '@/sdk/domain/errors';
import type { CaseUploadTarget } from '@/sdk/domain/ports/out/task-case-repository';
import { CaseFileStorage, type CaseFileStorageDependencies, EndedTargetError } from '@/sdk/infra/adapters/cases/case-file-storage';

export interface CaseFileUpload {
  readonly target: CaseUploadTarget;
  readonly file: Blob;
}

/** Sends a file where `start-upload` said. It answers `ended` when the storage no longer takes the target. */
export async function uploadCaseFile(storage: CaseFileStorageDependencies, { target: { url, fields }, file }: CaseFileUpload): Promise<'uploaded' | 'ended'> {
  try {
    await new CaseFileStorage(storage).upload({ url, fields, file });
    return 'uploaded';
  } catch (error) {
    if (error instanceof EndedTargetError) {
      return 'ended';
    }
    const why = storage.signal.aborted ? 'the time of the task was over' : error instanceof Error ? error.message : 'the storage did not take it';
    throw new WaldeSystemError(`The file could not be uploaded, so it is not on the case: ${why}.`, undefined);
  }
}
