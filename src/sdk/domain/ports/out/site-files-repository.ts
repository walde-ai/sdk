import type { Option } from '@/std';

import type { WaldeDownloadTarget, WaldeFile, WaldeFilesPage, WaldeUploadTarget } from '@/sdk/domain/entities/file';
import type { SiteFileStore } from '@/sdk/domain/entities/site-file-store';

/** One file of one store of a site. */
export interface SiteFileRepoInput {
  readonly siteId: string;
  readonly storeName: string;
  readonly path: string;
}

/** One page of a store's listing. */
export interface ListSiteFilesRepoInput {
  readonly siteId: string;
  readonly storeName: string;
  readonly prefix: string;
  readonly limit: number;
  readonly cursor: string;
}

/** An upload target to request: the file and the content type it will carry. */
export interface SiteFileUploadTargetRepoInput extends SiteFileRepoInput {
  readonly contentType: string;
}

/**
 * The two admin routes of a site's file stores: `GET /v1/sites/{id}/files`
 * and `POST /v1/sites/{id}/files/{name}/operations`. A failure throws an
 * `Error` whose message is the API's `metadata.error`.
 */
export interface SiteFilesRepository {
  list(siteId: string): Promise<SiteFileStore[]>;
  listFiles(input: ListSiteFilesRepoInput): Promise<WaldeFilesPage>;
  get(input: SiteFileRepoInput): Promise<Option<WaldeFile>>;
  delete(input: SiteFileRepoInput): Promise<void>;
  uploadTarget(input: SiteFileUploadTargetRepoInput): Promise<WaldeUploadTarget>;
  downloadTarget(input: SiteFileRepoInput): Promise<WaldeDownloadTarget>;
}
