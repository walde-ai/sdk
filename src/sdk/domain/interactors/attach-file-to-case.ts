import type { CaseAddress } from '@/sdk/domain/entities/case/case-address';
import { fileNameOfPath } from '@/sdk/domain/entities/case/walde-case-file';
import type { CaseFileSource, WaldeCaseFile } from '@/sdk/domain/entities/case/walde-case-file';
import type { WaldeUploadTarget } from '@/sdk/domain/entities/file';
import { WaldeLocalError, WaldeUsageError } from '@/sdk/domain/errors';
import type { CaseAdminRepository } from '@/sdk/domain/ports/out/case-admin-repository';
import type { IFilesUploadTransport } from '@/sdk/domain/ports/out/files-upload-transport';
import type { ISiteFileTransfer } from '@/sdk/domain/ports/out/site-file-transfer';

export interface AttachFileToCaseDependencies {
  readonly cases: Pick<CaseAdminRepository, 'onCase'>;
  /** Null on a client without a disk. */
  readonly disk: Pick<ISiteFileTransfer, 'sizeOf' | 'upload'> | null;
  readonly blobs: IFilesUploadTransport;
  /** The content type of a file, from its name. */
  readonly contentTypeOf: (name: string) => string;
}

export interface AttachFileToCaseInput {
  readonly address: CaseAddress;
  readonly source: CaseFileSource;
}

/** What the platform is told about a file, and the way its bytes go. */
interface FileToAttach {
  readonly name: string;
  readonly contentType: string;
  readonly sizeBytes: number;
  readonly upload: (target: WaldeUploadTarget) => Promise<void>;
}

/** Puts a file on a case: asks for a place to upload it to, uploads it, and attaches it. */
export class AttachFileToCase {
  constructor(private readonly dependencies: AttachFileToCaseDependencies) {}

  async execute({ address, source }: AttachFileToCaseInput): Promise<WaldeCaseFile> {
    const { cases } = this.dependencies;
    const { name, contentType, sizeBytes, upload } = await this.read(source);
    const started = await cases.onCase(address, 'start-upload', { name, contentType, sizeBytes });
    if (started.kind === 'attached') {
      return started.file;
    }
    await upload({ ...started.target, path: name });
    return cases.onCase(address, 'attach-file', { fileId: started.fileId, name });
  }

  private async read(source: CaseFileSource): Promise<FileToAttach> {
    return 'path' in source ? this.readPath(source) : this.readBlob(source);
  }

  private async readPath({ path, contentType: given }: Extract<CaseFileSource, { path: string }>): Promise<FileToAttach> {
    const { disk, contentTypeOf } = this.dependencies;
    if (disk === null) {
      throw new WaldeUsageError('Only the Node admin client attaches a file by its path. Give its blob and its name here.');
    }
    const name = fileNameOfPath(path);
    const contentType = given ?? contentTypeOf(name);
    const sizeBytes = await sizeOnDisk(disk, path);
    return { name, contentType, sizeBytes, upload: (target) => disk.upload(target, path, contentType) };
  }

  private readBlob({ blob, name, signal }: Extract<CaseFileSource, { blob: Blob }>): FileToAttach {
    const contentType = blob.type === '' ? this.dependencies.contentTypeOf(name) : blob.type;
    const upload = async (target: WaldeUploadTarget): Promise<void> => {
      const uploaded = await this.dependencies.blobs.upload(target, blob, signal);
      if (uploaded.isErr()) {
        throw uploaded.error;
      }
      // It can be aborted when the last byte has gone. The platform deletes what was uploaded and never attached.
      signal?.throwIfAborted();
    };
    return { name, contentType, sizeBytes: blob.size, upload };
  }
}

async function sizeOnDisk(disk: Pick<ISiteFileTransfer, 'sizeOf'>, path: string): Promise<number> {
  try {
    return await disk.sizeOf(path);
  } catch (error) {
    const cause = error instanceof Error ? error : new Error(String(error));
    throw new WaldeLocalError(`The file "${path}" cannot be read: ${cause.message}`, cause, { path });
  }
}
