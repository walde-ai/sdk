export type SiteStoreDocument = Record<string, unknown>;

export type SiteStoreIndexStatus = 'creating' | 'active';

export interface SiteStoreIndexSummary {
  readonly name: string;
  readonly partitionKey: string;
  /** The index's sort key attribute, or the empty string for none. */
  readonly sortKey: string;
  readonly status: SiteStoreIndexStatus;
}

export interface SiteStoreSummary {
  readonly name: string;
  readonly tableName: string;
  readonly partitionKey: string;
  /** The sort key attribute, or the empty string for a store without one. */
  readonly sortKey: string;
  /** The store's secondary indexes, each `creating` while DynamoDB builds it, then `active`. */
  readonly indexes: SiteStoreIndexSummary[];
  readonly terminationProtection: boolean;
  readonly schemaVersion: string;
  readonly schemaVersionCount: number;
  readonly jsonSchema: Record<string, unknown>;
  readonly approximateItemCount: number;
  readonly approximateSizeBytes: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface SiteStorePage {
  readonly items: SiteStoreDocument[];
  readonly nextCursor: string;
}
