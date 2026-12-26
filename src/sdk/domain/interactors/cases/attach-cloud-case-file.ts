import { onBehalfOfMember } from '@/sdk/domain/entities/case/signed-in-case-user';
import type { AttachedCaseFile } from '@/sdk/domain/entities/case/task-case-operations';
import { WaldeSystemError } from '@/sdk/domain/errors';
import type { CloudCaseFileParams } from '@/sdk/domain/ports/in/cloud-case-operations';
import type { ITaskCaseRepository } from '@/sdk/domain/ports/out/task-case-repository';

export interface AttachCloudCaseFileInput {
  /** The id of the case, or its number in digits. */
  readonly address: string;
  readonly file: CloudCaseFileParams;
}

/** A target that the storage no longer takes is asked for once more. */
const MAX_TARGETS = 2;

/** Puts bytes that a handler holds on a case: asks for a place to upload them to, uploads them, and attaches the file. */
export class AttachCloudCaseFile {
  constructor(private readonly cases: Pick<ITaskCaseRepository, 'onCase' | 'upload'>) {}

  async execute({ address, file }: AttachCloudCaseFileInput): Promise<AttachedCaseFile> {
    const { name, contentType, body, onBehalfOf } = file;
    const person = onBehalfOfMember(onBehalfOf);
    const blob = new Blob([body as Uint8Array<ArrayBuffer> | Blob], { type: contentType });
    for (let asked = 0; asked < MAX_TARGETS; asked += 1) {
      const started = await this.cases.onCase(address, 'start-upload', { name, contentType, sizeBytes: blob.size });
      if (started.kind === 'attached') {
        return { id: started.file.id };
      }
      if ((await this.cases.upload(started.target, blob)) === 'uploaded') {
        return await this.cases.onCase(address, 'attach-file', { fileId: started.fileId, name, ...person });
      }
    }
    throw new WaldeSystemError(`The file "${name}" could not be uploaded, because the storage did not take it. It is not on the case.`, undefined);
  }
}
