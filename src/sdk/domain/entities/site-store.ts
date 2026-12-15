export type SiteStoreDocument = Record<string, unknown>;

export interface SiteStoreSummary {
  readonly name: string;
  readonly tableName: string;
  readonly partitionKey: string;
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
