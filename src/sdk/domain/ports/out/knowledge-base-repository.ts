import {
  KnowledgeBaseAsset,
  KnowledgeBaseAssetBytes,
  KnowledgeBaseCatalogRecord,
  KnowledgeBaseFetchResult,
  KnowledgeBaseFolderItem,
  KnowledgeBaseMatch,
  KnowledgeBaseStagingUpload,
  KnowledgeBaseStructure,
  KnowledgeBaseThingVersion,
  KnowledgeBaseWriteItem,
} from '@/sdk/domain/entities/knowledge-base';

/**
 * Port for the Knowledge Base read and write surfaces. Backs the
 * `knowledgeBase({ projectId })` resource on `WaldeAdmin` and is implemented by
 * {@link HttpKnowledgeBaseRepository}, which calls the project-scoped `kb/*`
 * endpoints.
 */
export interface KnowledgeBaseRepository {
  search(projectId: string, params: { query: string; limit: number }): Promise<KnowledgeBaseMatch[]>;

  fetch(projectId: string, params: { path: string }): Promise<KnowledgeBaseFetchResult>;

  structure(projectId: string): Promise<KnowledgeBaseStructure>;

  items(projectId: string, params: { path: string; kind: string }): Promise<KnowledgeBaseFolderItem[]>;

  add(projectId: string, params: {
    version: number;
    id?: string;
    item: KnowledgeBaseWriteItem;
    hash: string;
    path: string;
    kind: string;
    name: string;
    description: string;
    labels: string[];
    embed: boolean;
    siteId?: string;
  }): Promise<KnowledgeBaseCatalogRecord>;

  remove(projectId: string, params: { id: string }): Promise<KnowledgeBaseThingVersion>;

  checkHash(projectId: string, params: { hash: string }): Promise<KnowledgeBaseThingVersion | null>;

  requestStagingUpload(projectId: string, params: { fileName: string; contentType: string }): Promise<KnowledgeBaseStagingUpload>;

  listAssets(projectId: string): Promise<KnowledgeBaseAsset[]>;

  fetchAssetBytes(projectId: string, params: { id: string; version?: number }): Promise<KnowledgeBaseAssetBytes>;
}
