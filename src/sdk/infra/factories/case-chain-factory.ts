import { AttachFileToCase } from '@/sdk/domain/interactors/attach-file-to-case';
import { DownloadCaseFile } from '@/sdk/domain/interactors/download-case-file';
import type { ISiteFileTransfer } from '@/sdk/domain/ports/out/site-file-transfer';
import type { ApiClient } from '@/sdk/infra/adapters/api-client';
import { FetchFilesUploadTransport } from '@/sdk/infra/adapters/files/fetch-files-upload-transport';
import { globalFetch } from '@/sdk/infra/adapters/http-request-handler';
import { HttpCaseAdminRepository } from '@/sdk/infra/adapters/repositories/http-case-admin-repo';
import { contentTypeOfUploadedFile } from '@/sdk/infra/adapters/uploaded-file-content-type';
import type { CaseChainDependencies } from '@/sdk/infra/futures/site-case-future';

export interface CaseChainFactoryParams {
  readonly apiClient: Pick<ApiClient, 'post'>;
  /** Null in a browser, which has no disk. */
  readonly disk: ISiteFileTransfer | null;
  /** The path of the cases, when it is not that of a deployed site. */
  readonly casesPathOf?: (siteId: string) => string;
}

/** What the chains on cases run on, the same for the Node and the browser client but for the disk. */
export function makeCaseChain({ apiClient, disk, casesPathOf }: CaseChainFactoryParams): CaseChainDependencies {
  const repository = new HttpCaseAdminRepository(apiClient, casesPathOf);
  const blobs = new FetchFilesUploadTransport(globalFetch);
  const attachFile = new AttachFileToCase({ cases: repository, disk, blobs, contentTypeOf: contentTypeOfUploadedFile });
  const downloadFile = new DownloadCaseFile({ cases: repository, disk });
  return { repository, attachFile, downloadFile };
}
