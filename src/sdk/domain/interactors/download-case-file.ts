import type { CaseAddress } from '@/sdk/domain/entities/case/case-address';
import type { DownloadedCaseFile } from '@/sdk/domain/entities/case/walde-case-file';
import { WaldeUsageError } from '@/sdk/domain/errors';
import type { CaseAdminRepository } from '@/sdk/domain/ports/out/case-admin-repository';
import type { ISiteFileTransfer } from '@/sdk/domain/ports/out/site-file-transfer';

export interface DownloadCaseFileDependencies {
  readonly cases: Pick<CaseAdminRepository, 'onCase'>;
  /** Null on a client without a disk. */
  readonly disk: Pick<ISiteFileTransfer, 'downloadNew'> | null;
}

export interface DownloadCaseFileInput {
  readonly address: CaseAddress;
  readonly fileId: string;
  readonly destPath: string;
}

/** Saves a file of a case at a path of the disk where nothing is yet. */
export class DownloadCaseFile {
  constructor(private readonly dependencies: DownloadCaseFileDependencies) {}

  async execute({ address, fileId, destPath }: DownloadCaseFileInput): Promise<DownloadedCaseFile> {
    const { cases, disk } = this.dependencies;
    if (disk === null) {
      throw new WaldeUsageError('Only the Node admin client saves a file on the disk. Use the address of openFile({ id }) here.');
    }
    const { file, target } = await cases.onCase(address, 'open-file', { fileId });
    await disk.downloadNew(target.url, destPath);
    return { file, destPath };
  }
}
