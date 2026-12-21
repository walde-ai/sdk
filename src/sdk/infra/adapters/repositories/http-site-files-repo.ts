import { Option, none, some } from '@/std';

import type { WaldeDownloadTarget, WaldeFile, WaldeFilesPage, WaldeUploadTarget } from '@/sdk/domain/entities/file';
import type { SiteFileStore } from '@/sdk/domain/entities/site-file-store';
import type {
  ListSiteFilesRepoInput,
  SiteFileRepoInput,
  SiteFileUploadTargetRepoInput,
  SiteFilesRepository,
} from '@/sdk/domain/ports/out/site-files-repository';
import { ApiClient } from '@/sdk/infra/adapters/api-client';

function operationsPath(siteId: string, storeName: string): string {
  return `/v1/sites/${encodeURIComponent(siteId)}/files/${encodeURIComponent(storeName)}/operations`;
}

/** The admin routes of a site's file stores, over the API client: the list, and the flat `{ op, ... }` operations body. */
export class HttpSiteFilesRepository implements SiteFilesRepository {
  constructor(private readonly apiClient: ApiClient) {}

  async list(siteId: string): Promise<SiteFileStore[]> {
    const data = await this.apiClient.get<SiteFileStore[]>(`/v1/sites/${encodeURIComponent(siteId)}/files`);
    return data
      .map((store): SiteFileStore => ({
        name: store.name,
        access: store.access,
        accept: [...store.accept],
        maxSizeBytes: store.maxSizeBytes,
        terminationProtection: store.terminationProtection,
      }))
      .sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
  }

  async listFiles(input: ListSiteFilesRepoInput): Promise<WaldeFilesPage> {
    const body: Record<string, unknown> = { op: 'list', prefix: input.prefix, limit: input.limit };
    if (input.cursor !== '') {
      body.cursor = input.cursor;
    }
    const data = await this.apiClient.post<WaldeFilesPage>(operationsPath(input.siteId, input.storeName), body);
    return { items: data.items, nextCursor: data.nextCursor };
  }

  async get(input: SiteFileRepoInput): Promise<Option<WaldeFile>> {
    const data = await this.apiClient.post<{ file: WaldeFile | null }>(
      operationsPath(input.siteId, input.storeName),
      { op: 'get', path: input.path },
    );
    return data.file === null ? none() : some(data.file);
  }

  async delete(input: SiteFileRepoInput): Promise<void> {
    await this.apiClient.post<Record<string, never>>(operationsPath(input.siteId, input.storeName), { op: 'delete', path: input.path });
  }

  async uploadTarget(input: SiteFileUploadTargetRepoInput): Promise<WaldeUploadTarget> {
    const data = await this.apiClient.post<{ target: WaldeUploadTarget }>(
      operationsPath(input.siteId, input.storeName),
      { op: 'upload-target', path: input.path, contentType: input.contentType },
    );
    return data.target;
  }

  async downloadTarget(input: SiteFileRepoInput): Promise<WaldeDownloadTarget> {
    const data = await this.apiClient.post<{ target: WaldeDownloadTarget }>(
      operationsPath(input.siteId, input.storeName),
      { op: 'download-target', path: input.path },
    );
    return data.target;
  }
}
