import {
  IngestContext,
  IngestItem,
  IngestionDelivery,
  IngestResume,
  KnowledgeBaseAsset,
  KnowledgeBaseAssetBytes,
  KnowledgeBaseCatalogRecord,
  KnowledgeBaseFetchResult,
  KnowledgeBaseFolderItem,
  KnowledgeBaseMatch,
  KnowledgeBaseReadAttachmentResult,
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

  fetch(projectId: string, params: { id: string; version?: string; chatId?: string }): Promise<KnowledgeBaseFetchResult>;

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

  /**
   * Fires ingestion of an item against the project's `POST /v1/projects/{id}/ingest`
   * endpoint. Returns the `deliveryToken` and the initial `pending` delivery so
   * the caller can poll {@link KnowledgeBaseRepository.getDelivery} until the
   * ingestion agent writes the terminal outcome. A clarification is resumed by a
   * second `ingest` carrying `resume`.
   */
  ingest(projectId: string, params: {
    item: IngestItem;
    context: IngestContext;
    resume?: IngestResume;
  }): Promise<{ deliveryToken: string; delivery: IngestionDelivery }>;

  /**
   * Polls the project's `GET /v1/projects/{id}/ingest/{deliveryToken}` delivery
   * endpoint. Returns the current delivery (`pending` while the ingestion agent
   * is still running, or the terminal `ingested` / `clarification` outcome), or
   * `null` when the token is unknown or has expired.
   */
  getDelivery(projectId: string, params: { deliveryToken: string }): Promise<IngestionDelivery | null>;

  /**
   * Reads a staged attachment's bytes for the current conversation against the
   * project's `POST /v1/projects/{id}/attachments/read` endpoint. The endpoint
   * resolves the staged bytes through the shared `StagingAttachmentReader`,
   * writes them durably under `chat-attachments/{tenantId}/{chatId}/{refKey}`,
   * and returns the encoded content plus the `refKey`. The bytes are therefore
   * permanent for the life of the chat regardless of whether the staging object
   * is later cleaned up.
   */
  readStagingAttachment(projectId: string, params: { stagingKey: string; chatId: string }): Promise<KnowledgeBaseReadAttachmentResult>;
}
