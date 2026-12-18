import { Option, none, some } from '@/std';

import type { SiteStoreDocument, SiteStoreIndexSummary, SiteStorePage, SiteStoreSummary } from '@/sdk/domain/entities/site-store';
import type {
  DeleteSiteStoreItemRepoInput,
  GetSiteStoreItemRepoInput,
  PutSiteStoreItemRepoInput,
  ScanSiteStoreRepoInput,
  StoreAdminRepository,
} from '@/sdk/domain/ports/out/store-admin-repository';
import { ApiClient } from '@/sdk/infra/adapters/api-client';

interface SiteStoreSummaryApiData extends Omit<SiteStoreSummary, 'sortKey' | 'indexes'> {
  readonly apiVersion?: string;
  readonly sortKey?: string;
  readonly indexes?: SiteStoreIndexSummary[];
}

interface SiteStorePageApiData extends SiteStorePage {
  readonly apiVersion?: string;
}

interface SiteStoreGetApiData {
  readonly found: boolean;
  readonly document: SiteStoreDocument;
}

function byName(left: SiteStoreSummary, right: SiteStoreSummary): number {
  if (left.name < right.name) {
    return -1;
  }
  if (left.name > right.name) {
    return 1;
  }
  return 0;
}

export class HttpStoreAdminRepository implements StoreAdminRepository {
  constructor(private readonly apiClient: ApiClient) {}

  async list(siteId: string): Promise<SiteStoreSummary[]> {
    const data = await this.apiClient.get<SiteStoreSummaryApiData[]>(
      `/v1/sites/${encodeURIComponent(siteId)}/stores`,
    );
    return data
      .map((entry): SiteStoreSummary => {
        const { apiVersion: _apiVersion, sortKey, indexes, ...summary } = entry;
        void _apiVersion;
        // An API that predates sort keys and indexes answers neither: the
        // store then has no sort key and no index.
        return { ...summary, sortKey: sortKey ?? '', indexes: indexes ?? [] };
      })
      .sort(byName);
  }

  async scan(input: ScanSiteStoreRepoInput): Promise<SiteStorePage> {
    const data = await this.apiClient.post<SiteStorePageApiData>(
      `/v1/sites/${encodeURIComponent(input.siteId)}/stores/${encodeURIComponent(input.storeName)}/scan`,
      {
        limit: input.limit,
        cursor: input.cursor,
        search: input.search,
      },
    );
    return {
      items: data.items,
      nextCursor: data.nextCursor,
    };
  }

  async get(input: GetSiteStoreItemRepoInput): Promise<Option<SiteStoreDocument>> {
    const data = await this.apiClient.post<SiteStoreGetApiData>(
      `/v1/sites/${encodeURIComponent(input.siteId)}/stores/${encodeURIComponent(input.storeName)}/items/get`,
      { key: input.key },
    );
    if (!data.found) {
      return none();
    }
    return some(data.document);
  }

  async put(input: PutSiteStoreItemRepoInput): Promise<SiteStoreDocument> {
    return await this.apiClient.post<SiteStoreDocument>(
      `/v1/sites/${encodeURIComponent(input.siteId)}/stores/${encodeURIComponent(input.storeName)}/items/put`,
      { document: input.document },
    );
  }

  async delete(input: DeleteSiteStoreItemRepoInput): Promise<void> {
    await this.apiClient.post<Record<string, never>>(
      `/v1/sites/${encodeURIComponent(input.siteId)}/stores/${encodeURIComponent(input.storeName)}/items/delete`,
      { key: input.key },
    );
  }
}
