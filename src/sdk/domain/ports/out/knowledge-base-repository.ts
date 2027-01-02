import {
  KnowledgeBaseAsset,
  KnowledgeBaseAssetBytes,
  KnowledgeBaseCatalogRecord,
  KnowledgeBaseFetchResult,
  KnowledgeBaseFolderItem,
  KnowledgeBaseMatch,
  KnowledgeBaseAttachmentUpload,
  KnowledgeBaseAttachmentDownload,
  KnowledgeBaseAttachmentSplit,
  KnowledgeBaseAttachmentView,
  KnowledgeBaseAttachmentViewRequest,
  KnowledgeBaseStructure,
  KnowledgeBaseThingVersion,
  KnowledgeBaseWriteItem,
  KnowledgeBaseWriteResult,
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
    path: string;
    kind: string;
    name: string;
    description: string;
    labels: string[];
    embed: boolean;
    siteId?: string;
  }): Promise<KnowledgeBaseWriteResult>;

  remove(projectId: string, params: { id: string }): Promise<KnowledgeBaseThingVersion>;

  /**
   * Requests a one-time upload target for a chat's durable attachment area
   * against the project's `POST /v1/projects/{id}/attachments/upload`
   * endpoint. The endpoint validates the tenant, project, and chat, creates a
   * fresh `refKey`, and returns it alongside a presigned `PUT` scoped to
   * exactly `chat-attachments/{tenantId}/{chatId}/{refKey}` in the
   * environment-wide storage bucket; the caller PUTs the bytes directly with
   * the declared content type and, with `sizeBytes`, of exactly that length.
   */
  requestAttachmentUpload(projectId: string, params: { chatId: string; fileName: string; contentType: string; sizeBytes?: number }): Promise<KnowledgeBaseAttachmentUpload>;

  listAssets(projectId: string): Promise<KnowledgeBaseAsset[]>;

  fetchAssetBytes(projectId: string, params: { id: string; version?: number }): Promise<KnowledgeBaseAssetBytes>;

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

  /**
   * Shows a durable chat attachment as a model can read it: a Word document
   * and an Excel workbook as text, and an iPhone photo as an image. Null when
   * the platform opens no file of this format, and for an API that knows no
   * views. Resolves with the `POST /v1/projects/{id}/attachments/split`
   * endpoint of the API.
   */
  viewChatAttachment(projectId: string, request: KnowledgeBaseAttachmentViewRequest): Promise<KnowledgeBaseAttachmentView | null>;
}
