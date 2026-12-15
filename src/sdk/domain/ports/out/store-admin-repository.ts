import type { Option } from '@/std';

import type { SiteStoreDocument, SiteStorePage, SiteStoreSummary } from '@/sdk/domain/entities/site-store';

export interface ScanSiteStoreRepoInput {
  readonly siteId: string;
  readonly storeName: string;
  readonly limit: number;
  readonly cursor: string;
  readonly search: string;
}

export interface GetSiteStoreItemRepoInput {
  readonly siteId: string;
  readonly storeName: string;
  readonly key: Record<string, string>;
}

export interface PutSiteStoreItemRepoInput {
  readonly siteId: string;
  readonly storeName: string;
  readonly document: SiteStoreDocument;
}

export interface DeleteSiteStoreItemRepoInput {
  readonly siteId: string;
  readonly storeName: string;
  readonly key: Record<string, string>;
}

export interface StoreAdminRepository {
  list(siteId: string): Promise<SiteStoreSummary[]>;
  scan(input: ScanSiteStoreRepoInput): Promise<SiteStorePage>;
  get(input: GetSiteStoreItemRepoInput): Promise<Option<SiteStoreDocument>>;
  put(input: PutSiteStoreItemRepoInput): Promise<SiteStoreDocument>;
  delete(input: DeleteSiteStoreItemRepoInput): Promise<void>;
}
