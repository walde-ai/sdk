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
  KnowledgeBaseAttachmentUpload,
  KnowledgeBaseAttachmentDownload,
  KnowledgeBaseAttachmentSplit,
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

  /**
   * Requests a one-time upload target for a chat's durable attachment area
   * against the project's `POST /v1/projects/{id}/attachments/upload`
   * endpoint. The endpoint validates the tenant, project, and chat, creates a
   * fresh `refKey`, and returns it alongside a presigned `PUT` scoped to
   * exactly `chat-attachments/{tenantId}/{chatId}/{refKey}` in the
   * environment-wide storage bucket; the caller PUTs the bytes directly with
   * the declared content type.
   */
  requestAttachmentUpload(projectId: string, params: { chatId: string; fileName: string; contentType: string }): Promise<KnowledgeBaseAttachmentUpload>;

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
   * Mints a short-lived presigned `GET` for an existing durable chat
   * attachment against the project's `POST /v1/projects/{id}/attachments/
   * download` endpoint. The endpoint validates the tenant, project, and chat
   * with the same tenant-and-chat validation as the upload endpoint and
   * returns the `downloadUrl` the `AttachmentMaterializer` fetches the bytes
   * over HTTPS from — the lazy pull behind the `view_file` tool's first view.
   */
  downloadChatAttachment(projectId: string, params: { chatId: string; refKey: string }): Promise<KnowledgeBaseAttachmentDownload>;

  /**
   * Asks the project's `POST /v1/projects/{id}/attachments/split` endpoint
   * whether a durable chat attachment exceeds its format's limits and, when
   * it does, prepares and durably stores the split pieces. The endpoint is
   * the single decision point; the caller supplies the tile geometry it
   * resolved for the model that will perceive the pieces (`tileSide` and
   * `overlapPercent`, used only when the file is an image). The returned
   * descriptor is one of two closed kinds: `whole` (a presigned `GET` for the
   * original — download and return the file whole) or `split` (the piece
   * manifest, every entry with its own presigned `GET` — the pieces are
   * already stored under `{refKey}.views/{viewKey}/`).
   */
  splitChatAttachment(projectId: string, params: { chatId: string; refKey: string; tileSide: number; overlapPercent: number }): Promise<KnowledgeBaseAttachmentSplit>;
}
